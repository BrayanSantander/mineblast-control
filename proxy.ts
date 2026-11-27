/*
 * Proxy de Next.js 16 (antes "middleware"). Se ejecuta antes de cada
 * solicitud y aplica las barreras de seguridad comunes:
 *
 *   1. HTTPS: en producción redirige http → https (detrás del balanceador
 *      de AWS se lee X-Forwarded-Proto) y envía HSTS.
 *   2. Cabeceras: CSP, X-Frame-Options, nosniff, Referrer-Policy, etc.
 *   3. CSRF: las escrituras a la API (POST/PUT/PATCH/DELETE) solo se
 *      aceptan si el Origin coincide con el del sitio.
 *   4. Límite de solicitudes por IP (login y API) → 429; cuerpo > 256 KB → 413.
 *   5. Sesión: si la cookie no tiene firma válida o venció, las pantallas
 *      redirigen a /login y la API responde 401. Es una comprobación
 *      optimista (no consulta la base); la verificación completa de sesión,
 *      revocación y permisos se repite en cada Route Handler
 *      (lib/autorizacion.ts).
 */

import { NextResponse, type NextRequest } from "next/server";

import { consumir, LIMITES } from "@/lib/limite";
import { COOKIE_SESION, leerSesionFirmada } from "@/lib/seguridad";
import { ipCliente } from "@/lib/ip-cliente";

const RUTAS_PUBLICAS = [
  "/login",
  "/offline",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/session",
  "/api/auth/solicitar",
  "/api/salud",
  "/manifest.webmanifest",
  "/sw.js",
];

const METODOS_ESCRITURA = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const LIMITE_CUERPO = 256 * 1024;
const produccion = process.env.NODE_ENV === "production";

/*
 * Política de contenido. Sin dominios externos: todo se sirve desde el
 * propio sitio. 'unsafe-inline' en scripts es necesario porque las páginas
 * se generan estáticamente (Next inserta scripts en línea sin nonce); el
 * resto de directivas sigue bloqueando scripts de otros orígenes, marcos,
 * objetos y envíos de formularios a terceros.
 */
function politicaContenido(https: boolean) {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${produccion ? "" : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Solo si la conexión ya es HTTPS: sobre http (puesto local, http://localhost) obligaría al navegador a
    // pedir los scripts por https a un servidor que no lo atiende y la aplicación quedaría sin JavaScript.
    ...(produccion && https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

function conCabecerasSeguras(response: NextResponse, https: boolean) {
  response.headers.set("Content-Security-Policy", politicaContenido(https));
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  response.headers.set("X-DNS-Prefetch-Control", "off");
  response.headers.set("X-Permitted-Cross-Domain-Policies", "none");
  if (https && produccion) {
    // Un año, incluye subdominios. El navegador nunca volverá a usar http.
    response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return response;
}

function ipDe(request: NextRequest) {
  return ipCliente(request);
}

/* El sitio se identifica por el host que ve el navegador (detrás del balanceador de AWS puede llegar en X-Forwarded-Host). */
function hostPublico(request: NextRequest) {
  return (request.headers.get("x-forwarded-host") || request.headers.get("host") || request.nextUrl.host).toLowerCase();
}

/*
 * Protección CSRF por verificación de origen (OWASP). Los navegadores
 * envían Origin en toda escritura entre sitios; si viene y no coincide, se
 * rechaza. Sec-Fetch-Site «cross-site» también se rechaza. Clientes sin
 * navegador (scripts de prueba) no envían ninguno de los dos y no portan
 * la cookie de otro sitio, así que no son un vector de CSRF.
 */
function origenValido(request: NextRequest) {
  const permitidos = new Set(
    [hostPublico(request), ...(process.env.MINEBLAST_ORIGENES_PERMITIDOS ?? "").split(",")]
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean)
  );
  const origen = request.headers.get("origin");
  if (origen) {
    try {
      return permitidos.has(new URL(origen).host.toLowerCase());
    } catch {
      return false;
    }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const proto = (request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "")).split(",")[0].trim();
  const https = proto === "https";

  // 1. HTTPS obligatorio en producción (no aplica al chequeo de salud interno).
  if (produccion && !https && process.env.MINEBLAST_FORZAR_HTTPS !== "0" && pathname !== "/api/salud") {
    const url = new URL(request.url);
    url.protocol = "https:";
    url.host = hostPublico(request);
    return NextResponse.redirect(url, 308);
  }

  const esApi = pathname.startsWith("/api/");

  // 3. CSRF
  if (esApi && METODOS_ESCRITURA.has(request.method) && !origenValido(request)) {
    return conCabecerasSeguras(
      NextResponse.json({ error: "Origen de la solicitud no permitido.", codigo: "ORIGEN_NO_PERMITIDO" }, { status: 403 }),
      https
    );
  }

  // Tamaño máximo del cuerpo: ninguna operación legítima envía más de 256 KB.
  const largo = Number(request.headers.get("content-length") ?? 0);
  if (esApi && largo > LIMITE_CUERPO) {
    return conCabecerasSeguras(
      NextResponse.json({ error: "La solicitud es demasiado grande.", codigo: "CUERPO_EXCESIVO" }, { status: 413 }),
      https
    );
  }

  // 4. Límite de solicitudes
  if (esApi && pathname !== "/api/salud") {
    const esLogin = pathname === "/api/auth/login" || pathname === "/api/auth/solicitar";
    const espera = esLogin
      ? consumir(`login:${ipDe(request)}`, LIMITES.login)
      : consumir(`api:${ipDe(request)}`, LIMITES.api);
    if (espera > 0) {
      const r = NextResponse.json(
        { error: "Demasiadas solicitudes. Espera un momento e intenta nuevamente.", codigo: "LIMITE" },
        { status: 429 }
      );
      r.headers.set("Retry-After", String(espera));
      return conCabecerasSeguras(r, https);
    }
  }

  // 5. Sesión
  const esPublica = RUTAS_PUBLICAS.some((ruta) => pathname === ruta);
  const sesion = leerSesionFirmada(request.cookies.get(COOKIE_SESION)?.value);

  if (esPublica) {
    // Quien ya tiene sesión no necesita volver a ver el formulario.
    if (pathname === "/login" && sesion) {
      return conCabecerasSeguras(NextResponse.redirect(new URL("/inicio", request.url)), https);
    }
    return conCabecerasSeguras(NextResponse.next(), https);
  }

  if (!sesion) {
    if (esApi) {
      return conCabecerasSeguras(
        NextResponse.json(
          { error: "Sesión no válida o vencida. Ingresa nuevamente.", codigo: "NO_AUTENTICADO" },
          { status: 401 }
        ),
        https
      );
    }

    const login = new URL("/login", request.url);
    if (pathname !== "/" && pathname !== "/inicio") {
      login.searchParams.set("siguiente", pathname + search);
    }
    const response = NextResponse.redirect(login);
    response.cookies.delete(COOKIE_SESION);
    return conCabecerasSeguras(response, https);
  }

  const response = NextResponse.next();
  // Las respuestas de la API con datos de la operación no se guardan en cachés intermedias.
  if (esApi) response.headers.set("Cache-Control", "no-store");
  return conCabecerasSeguras(response, https);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|icons/|.*\\.(?:png|jpg|jpeg|svg|ico|webp|woff2?)$).*)"],
};
