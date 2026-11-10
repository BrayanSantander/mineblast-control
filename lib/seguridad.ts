/*
 * Primitivas de seguridad de MineBlast Control.
 *
 * - Contraseñas: scrypt con sal aleatoria por usuario (nunca texto plano).
 * - Segundo factor: TOTP (RFC 6238) para perfiles privilegiados.
 * - Sesión: token firmado con HMAC-SHA256. El navegador no puede
 *   fabricar ni modificar una sesión sin conocer el secreto del servidor.
 *
 * Este módulo no usa la base de datos, para que también pueda
 * importarse desde proxy.ts.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/*
 * En producción la cookie usa el prefijo __Host-: el navegador solo la
 * acepta si viene por HTTPS, con Path=/ y sin Domain, de modo que ni un
 * subdominio ni una conexión sin cifrar pueden fijarla o sobrescribirla.
 */
export const COOKIE_SESION =
  process.env.NODE_ENV === "production" && process.env.MINEBLAST_COOKIE_INSEGURA !== "1"
    ? "__Host-mineblast_session"
    : "mineblast_session";

/* Cierre por inactividad (minutos): más corto para perfiles privilegiados. */
export function minutosInactividad(rol: string): number {
  const general = Number(process.env.MINEBLAST_MINUTOS_INACTIVIDAD) || 60;
  const privilegiado = Number(process.env.MINEBLAST_MINUTOS_INACTIVIDAD_PRIVILEGIADO) || 30;
  return rol === "SUPERVISOR" || rol === "ADMINISTRADOR" ? Math.min(general, privilegiado) : general;
}

/* Duración de una sesión: un turno de 8 horas. */
export const DURACION_SESION_SEG = 60 * 60 * 8;

/* ------------------------------------------------------------------ */
/* Secreto de firma                                                     */
/* ------------------------------------------------------------------ */

let secretoCache: Buffer | null = null;

/*
 * En producción el secreto se define en la variable de entorno
 * MINEBLAST_SESSION_SECRET (32 caracteres o más). En desarrollo, si no
 * existe, se genera uno aleatorio y se guarda en data/.session-secret
 * para que las sesiones sobrevivan a un reinicio del servidor.
 */
export function secretoSesion(): Buffer {
  if (secretoCache) return secretoCache;

  const desdeEntorno = process.env.MINEBLAST_SESSION_SECRET;

  if (desdeEntorno && desdeEntorno.length >= 32) {
    secretoCache = Buffer.from(desdeEntorno, "utf8");
    return secretoCache;
  }

  /*
   * En la nube no hay disco persistente ni compartido entre instancias: un
   * secreto local invalidaría las sesiones en cada despliegue o instancia.
   * Por eso en producción el secreto es obligatorio (AWS Secrets Manager).
   */
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "[seguridad] MINEBLAST_SESSION_SECRET no está definido o tiene menos de 32 caracteres. " +
        "Defínalo en AWS Secrets Manager (ver docs/DESPLIEGUE_AWS.md)."
    );
  }

  const carpeta = path.join(process.cwd(), "data");
  const archivo = path.join(carpeta, ".session-secret");

  if (!fs.existsSync(carpeta)) {
    fs.mkdirSync(carpeta, { recursive: true });
  }

  if (!fs.existsSync(archivo)) {
    fs.writeFileSync(archivo, randomBytes(48).toString("hex"), {
      mode: 0o600,
    });
  }

  secretoCache = Buffer.from(fs.readFileSync(archivo, "utf8").trim(), "utf8");
  return secretoCache;
}

/* ------------------------------------------------------------------ */
/* Contraseñas                                                          */
/* ------------------------------------------------------------------ */

/*
 * Parámetros de scrypt según OWASP Password Storage Cheat Sheet: N = 2^15,
 * r = 8, p = 3 (32 MiB por cálculo). El hash guarda sus parámetros, así que
 * los hash antiguos (N = 2^14, r = 8, p = 1) se siguen verificando y se
 * actualizan solos en el siguiente ingreso correcto (necesitaRehash).
 */
const SCRYPT = { N: 32768, r: 8, p: 3 };
const MAXMEM = 128 * 1024 * 1024;

export function hashPassword(password: string): string {
  const sal = randomBytes(16);
  const hash = scryptSync(password.normalize("NFC"), sal, 64, { ...SCRYPT, maxmem: MAXMEM });
  return `scrypt$${SCRYPT.N}.${SCRYPT.r}.${SCRYPT.p}$${sal.toString("base64")}$${hash.toString("base64")}`;
}

function parametros(campo: string) {
  const [n, r = "8", p = "1"] = campo.split(".");
  return { N: Number(n), r: Number(r), p: Number(p) };
}

export function verificarPassword(password: string, almacenado: string): boolean {
  const partes = almacenado.split("$");

  if (partes.length !== 4 || partes[0] !== "scrypt") {
    return false;
  }

  const prm = parametros(partes[1]);
  if (!(prm.N >= 1024 && prm.N <= 1 << 20 && prm.r >= 1 && prm.r <= 32 && prm.p >= 1 && prm.p <= 16)) return false;
  const sal = Buffer.from(partes[2], "base64");
  const esperado = Buffer.from(partes[3], "base64");
  const calculado = scryptSync(password.normalize("NFC"), sal, esperado.length, { ...prm, maxmem: MAXMEM });

  return calculado.length === esperado.length && timingSafeEqual(calculado, esperado);
}

/* El hash usa parámetros más débiles que los vigentes: conviene recalcularlo. */
export function necesitaRehash(almacenado: string): boolean {
  const partes = almacenado.split("$");
  if (partes.length !== 4) return true;
  const prm = parametros(partes[1]);
  return prm.N < SCRYPT.N || prm.r < SCRYPT.r || prm.p < SCRYPT.p;
}

/*
 * Política de contraseñas alineada con NIST SP 800-63B (rev. 4):
 *   - largo mínimo de 12 caracteres y máximo de 128 (se aceptan espacios
 *     y cualquier carácter, para permitir frases de paso);
 *   - sin reglas de composición obligatorias (mayúsculas, símbolos…),
 *     que según NIST no mejoran la seguridad real;
 *   - se rechazan claves comunes, filtradas o predecibles por contexto
 *     (nombre del sistema, de la empresa, de la mina o del usuario) y las
 *     formadas por un solo carácter repetido o una secuencia.
 * El segundo factor (TOTP) se exige a los perfiles con más privilegios.
 */
export const LARGO_MINIMO_PASSWORD = 12;
export const LARGO_MAXIMO_PASSWORD = 128;

const CLAVES_PROHIBIDAS = [
  "password", "contraseña", "contrasena", "123456", "qwerty", "admin", "administrador", "bienvenido",
  "mineblast", "holesteck", "transito", "tránsito", "explosivo", "polvorin", "polvorín", "supervisor",
  "jefeturno", "minera", "chile", "iloveyou", "letmein", "abc123", "111111", "000000",
];

export function validarPoliticaPassword(password: string, usuario: string): string | null {
  const p = password.normalize("NFC");
  if ([...p].length < LARGO_MINIMO_PASSWORD) {
    return `La contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres. Puedes usar una frase.`;
  }
  if ([...p].length > LARGO_MAXIMO_PASSWORD) {
    return `La contraseña no puede superar ${LARGO_MAXIMO_PASSWORD} caracteres.`;
  }
  const minus = p.toLowerCase();
  if (usuario && minus.includes(usuario.toLowerCase())) {
    return "La contraseña no puede contener el nombre de usuario.";
  }
  if (/^(.)\1+$/.test(p)) {
    return "La contraseña no puede ser un solo carácter repetido.";
  }
  const secuencias = "abcdefghijklmnopqrstuvwxyz0123456789qwertyuiopasdfghjklzxcvbnm";
  if (secuencias.includes(minus) || secuencias.split("").reverse().join("").includes(minus)) {
    return "La contraseña no puede ser una secuencia de teclado.";
  }
  // Se quitan números y símbolos para detectar «Mineblast2026!» y similares.
  const nucleo = minus.replace(/[^a-záéíóúñ]/g, "");
  // Una palabra prohibida con números o letras sueltas alrededor («polvorin2026xx») también se rechaza.
  if (CLAVES_PROHIBIDAS.some((c) => minus === c || (nucleo.includes(c) && nucleo.replace(c, "").length < 4))) {
    return "La contraseña es demasiado común o predecible. Usa una frase que no tenga que ver con la empresa ni con el sistema.";
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Segundo factor: contraseña de un solo uso basada en tiempo (TOTP)    */
/* RFC 6238 / RFC 4226, SHA-1, 6 dígitos, paso de 30 s. Compatible con  */
/* Google Authenticator, Microsoft Authenticator y similares.           */
/* ------------------------------------------------------------------ */

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(buffer: Buffer): string {
  let bits = 0;
  let valor = 0;
  let salida = "";
  for (const byte of buffer) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += BASE32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) salida += BASE32[(valor << (5 - bits)) & 31];
  return salida;
}

export function desdeBase32(texto: string): Buffer {
  const limpio = texto.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const c of limpio) {
    valor = (valor << 5) | BASE32.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export const PASO_TOTP_SEG = 30;

export function generarSecretoTotp(): string {
  return base32(randomBytes(20)); // 160 bits, lo que recomienda el RFC 4226
}

export function codigoTotp(secreto: string, paso: number): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(paso));
  const hmac = createHmac("sha1", desdeBase32(secreto)).update(contador).digest();
  const desplazamiento = hmac[hmac.length - 1] & 0x0f;
  const binario = (hmac.readUInt32BE(desplazamiento) & 0x7fffffff) % 1_000_000;
  return String(binario).padStart(6, "0");
}

/*
 * Acepta el código del paso actual o de uno adyacente (desfase de reloj de
 * ±30 s). Devuelve el paso usado, o null. Quien llama guarda el último paso
 * aceptado y rechaza códigos de pasos iguales o anteriores (anti-repetición).
 */
export function verificarTotp(secreto: string, codigo: string, ultimoPaso: number | null, ahoraMs = Date.now()): number | null {
  const limpio = String(codigo ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(limpio)) return null;
  const actual = Math.floor(ahoraMs / 1000 / PASO_TOTP_SEG);
  for (const paso of [actual, actual - 1, actual + 1]) {
    if (ultimoPaso !== null && paso <= ultimoPaso) continue;
    const esperado = Buffer.from(codigoTotp(secreto, paso));
    if (timingSafeEqual(esperado, Buffer.from(limpio))) return paso;
  }
  return null;
}

export function uriTotp(secreto: string, usuario: string): string {
  const emisor = "MineBlast Control";
  const etiqueta = encodeURIComponent(`${emisor}:${usuario}`);
  return `otpauth://totp/${etiqueta}?secret=${secreto}&issuer=${encodeURIComponent(emisor)}&algorithm=SHA1&digits=6&period=${PASO_TOTP_SEG}`;
}

/* Perfiles que deben usar segundo factor. */
export function rolesConMfa(): string[] {
  return (process.env.MINEBLAST_MFA_ROLES ?? "SUPERVISOR,ADMINISTRADOR")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);
}

/* El segundo factor es obligatorio en producción, o si se fuerza con MINEBLAST_MFA_OBLIGATORIO=1. */
export function mfaObligatorio(rol: string): boolean {
  const activo = process.env.MINEBLAST_MFA_OBLIGATORIO
    ? process.env.MINEBLAST_MFA_OBLIGATORIO === "1"
    : process.env.NODE_ENV === "production";
  return activo && rolesConMfa().includes(rol);
}

/* ------------------------------------------------------------------ */
/* Cifrado de datos sensibles en la base (secretos TOTP)                */
/* AES-256-GCM. La clave se deriva (HKDF-SHA256) de MINEBLAST_CLAVE_DATOS */
/* o, si no existe, del secreto de sesión.                              */
/* ------------------------------------------------------------------ */

function claveDatos(): Buffer {
  const base = process.env.MINEBLAST_CLAVE_DATOS ? Buffer.from(process.env.MINEBLAST_CLAVE_DATOS, "utf8") : secretoSesion();
  return Buffer.from(hkdfSync("sha256", base, Buffer.alloc(0), "mineblast-datos-v1", 32));
}

export function cifrar(texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", claveDatos(), iv);
  const datos = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${datos.toString("base64")}`;
}

export function descifrar(valor: string): string {
  if (!valor.startsWith("v1:")) return valor;
  const [, iv, tag, datos] = valor.split(":");
  const d = createDecipheriv("aes-256-gcm", claveDatos(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(datos, "base64")), d.final()]).toString("utf8");
}

/* ------------------------------------------------------------------ */
/* Token de sesión                                                      */
/* ------------------------------------------------------------------ */

export type CargaSesion = {
  sid: string; // identificador de la sesión en la tabla sesiones
  uid: string; // identificador del usuario
  exp: number; // vencimiento (segundos UNIX)
};

function b64url(buffer: Buffer) {
  return buffer.toString("base64url");
}

export function firmarSesion(carga: CargaSesion): string {
  const cuerpo = b64url(Buffer.from(JSON.stringify(carga), "utf8"));
  const firma = b64url(createHmac("sha256", secretoSesion()).update(cuerpo).digest());
  return `${cuerpo}.${firma}`;
}

/*
 * Verifica firma y vencimiento. No consulta la base de datos: la
 * revocación (cierre de sesión, usuario desactivado) se comprueba en
 * lib/autorizacion.ts, antes de tocar datos.
 */
export function leerSesionFirmada(token: string | undefined | null): CargaSesion | null {
  if (!token || !token.includes(".")) return null;

  const [cuerpo, firma] = token.split(".");
  const esperada = createHmac("sha256", secretoSesion()).update(cuerpo).digest();
  const recibida = Buffer.from(firma ?? "", "base64url");

  if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) {
    return null;
  }

  try {
    const carga = JSON.parse(Buffer.from(cuerpo, "base64url").toString("utf8")) as CargaSesion;

    if (!carga.sid || !carga.uid || typeof carga.exp !== "number") return null;
    if (carga.exp <= Math.floor(Date.now() / 1000)) return null;

    return carga;
  } catch {
    return null;
  }
}

export function opcionesCookie(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    // En producción la cookie solo viaja por HTTPS (el balanceador de ECS Express Mode solo escucha HTTPS).
    secure: process.env.NODE_ENV === "production" && process.env.MINEBLAST_COOKIE_INSEGURA !== "1",
    path: "/",
    maxAge,
  };
}
