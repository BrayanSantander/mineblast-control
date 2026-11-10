import { NextRequest, NextResponse } from "next/server";

import { correosDeAdministradores, registrarSolicitud } from "@/lib/cuentas";
import { enviarCorreo, escapar, urlAcceso } from "@/lib/correo";
import { NOMBRE_ROL } from "@/lib/usuarios";
import { problemaEnEntrada } from "@/lib/validacion";

/*
 * «¿Olvidaste tu contraseña?»: deja una solicitud para el administrador.
 * La respuesta es siempre la misma, exista o no la cuenta.
 */

const RESPUESTA =
  "Solicitud recibida. Si la cuenta existe y está activa, el administrador te enviará una clave temporal.";

/* Límite simple por dirección: 5 solicitudes cada 15 minutos. */
const intentos = new Map<string, number[]>();

function excedeLimite(clave: string) {
  const ahora = Date.now();
  const recientes = (intentos.get(clave) ?? []).filter((t) => ahora - t < 15 * 60_000);
  recientes.push(ahora);
  intentos.set(clave, recientes);
  return recientes.length > 5;
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const problemaEntrada = problemaEnEntrada(body);
  if (problemaEntrada) {
    return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });
  }
  const usuario = String(body.usuario ?? "").trim().toLowerCase();

  if (!usuario) {
    return NextResponse.json({ error: "Ingresa tu nombre de usuario." }, { status: 400 });
  }

  const origen = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (excedeLimite(origen)) {
    return NextResponse.json({ error: "Demasiadas solicitudes. Intenta nuevamente en unos minutos." }, { status: 429 });
  }

  const { creada, usuario: cuenta } = await registrarSolicitud(usuario);

  // Aviso por correo a los administradores (si el envío está configurado).
  if (creada && cuenta) {
    const destino = urlAcceso().replace(/\/login$/, "/administracion/usuarios");
    for (const para of await correosDeAdministradores()) {
      void enviarCorreo({
        para,
        asunto: `Solicitud de clave temporal: ${cuenta.usuario}`,
        texto: `${cuenta.nombre} (${cuenta.usuario}, ${NOMBRE_ROL[cuenta.rol]}) pidió una clave temporal de acceso.\n\nAtiéndela en ${destino}`,
        html: `<p><b>${escapar(cuenta.nombre)}</b> (${escapar(cuenta.usuario)}, ${NOMBRE_ROL[cuenta.rol]}) pidió una clave temporal de acceso a MineBlast Control.</p><p><a href="${destino}">Abrir Usuarios y roles</a></p>`,
      });
    }
  }

  return NextResponse.json({ mensaje: RESPUESTA });
}
