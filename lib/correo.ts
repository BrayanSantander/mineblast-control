/*
 * Envío de correos por SMTP, sin dependencias externas.
 *
 * Sirve con cualquier servidor SMTP con autenticación: Gmail o Google
 * Workspace (smtp.gmail.com, puerto 465, con «contraseña de aplicación»),
 * Microsoft 365 (smtp.office365.com, puerto 587) o el servidor de la empresa.
 *
 * Variables de entorno:
 *   SMTP_HOST, SMTP_PORT (465 por defecto), SMTP_USER, SMTP_PASSWORD,
 *   SMTP_FROM  («MineBlast Control <cuenta@dominio.cl>»; por defecto SMTP_USER)
 * El puerto 465 usa TLS directo; cualquier otro exige STARTTLS.
 * SMTP_SIN_TLS=1 desactiva el cifrado y solo se acepta para pruebas locales.
 */

import net from "node:net";
import os from "node:os";
import tls from "node:tls";
import { randomUUID } from "node:crypto";

export type Correo = {
  para: string;
  asunto: string;
  texto: string;
  html: string;
};

export type ResultadoEnvio = { enviado: true } | { enviado: false; motivo: string };

const TIEMPO_MAXIMO_MS = 20_000;

export function correoConfigurado(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD);
}

export function esCorreoValido(valor: string): boolean {
  return /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i.test(valor);
}

/* ------------------------------------------------------------------ */
/* Lectura de respuestas SMTP (pueden venir en varias líneas)           */
/* ------------------------------------------------------------------ */

type Respuesta = { codigo: number; texto: string };

class Canal {
  private buffer = "";
  private cola: Respuesta[] = [];
  private esperando: { resolver: (r: Respuesta) => void; rechazar: (e: Error) => void } | null = null;
  private falla: Error | null = null;
  socket!: net.Socket;

  conectar(socket: net.Socket) {
    this.socket = socket;
    this.buffer = "";
    socket.on("data", (d: Buffer) => {
      this.buffer += d.toString("utf8");
      this.procesar();
    });
    socket.on("error", (e) => this.fallar(e));
    socket.on("close", () => this.fallar(new Error("El servidor de correo cerró la conexión.")));
  }

  soltar() {
    this.socket.removeAllListeners("data");
    this.socket.removeAllListeners("error");
    this.socket.removeAllListeners("close");
  }

  private fallar(e: Error) {
    this.falla ??= e;
    if (this.esperando) {
      const { rechazar } = this.esperando;
      this.esperando = null;
      rechazar(e);
    }
  }

  private procesar() {
    for (;;) {
      const lineas = this.buffer.split("\r\n");
      const fin = lineas.findIndex((l, i) => i < lineas.length - 1 && /^\d{3}(?: |$)/.test(l));
      if (fin < 0) break;
      const respuesta = lineas.slice(0, fin + 1);
      this.buffer = lineas.slice(fin + 1).join("\r\n");
      this.cola.push({ codigo: Number(respuesta[fin].slice(0, 3)), texto: respuesta.join(" | ") });
    }
    if (this.esperando && this.cola.length) {
      const { resolver } = this.esperando;
      this.esperando = null;
      resolver(this.cola.shift()!);
    }
  }

  leer(): Promise<Respuesta> {
    if (this.cola.length) return Promise.resolve(this.cola.shift()!);
    if (this.falla) return Promise.reject(this.falla);
    return new Promise((resolver, rechazar) => {
      this.esperando = { resolver, rechazar };
    });
  }

  async comando(linea: string | null, esperado: number[], ocultar = false): Promise<Respuesta> {
    if (linea !== null) this.socket.write(linea + "\r\n");
    const r = await this.leer();
    if (!esperado.includes(r.codigo)) {
      const enviado = linea === null ? "conexión" : ocultar ? "autenticación" : linea.split(" ")[0];
      throw new Error(`El servidor de correo rechazó ${enviado}: ${r.texto}`);
    }
    return r;
  }
}

/* ------------------------------------------------------------------ */
/* Construcción del mensaje MIME                                        */
/* ------------------------------------------------------------------ */

const base64Lineas = (texto: string) =>
  Buffer.from(texto, "utf8")
    .toString("base64")
    .replace(/.{1,76}/g, "$&\r\n")
    .trimEnd();

const encabezadoUtf8 = (texto: string) =>
  /^[\x20-\x7e]*$/.test(texto) ? texto : `=?UTF-8?B?${Buffer.from(texto, "utf8").toString("base64")}?=`;

function direccion(valor: string): { nombre: string; correo: string } {
  const m = valor.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { nombre: m[1].replace(/^"|"$/g, ""), correo: m[2].trim() } : { nombre: "", correo: valor.trim() };
}

function construirMensaje(remitente: { nombre: string; correo: string }, c: Correo): string {
  const limite = `mb-${randomUUID()}`;
  const dominio = remitente.correo.split("@")[1] ?? "localhost";
  const de = remitente.nombre ? `${encabezadoUtf8(remitente.nombre)} <${remitente.correo}>` : remitente.correo;

  return [
    `From: ${de}`,
    `To: ${c.para}`,
    `Subject: ${encabezadoUtf8(c.asunto)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomUUID()}@${dominio}>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${limite}"`,
    "",
    `--${limite}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lineas(c.texto),
    `--${limite}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lineas(c.html),
    `--${limite}--`,
    "",
  ].join("\r\n");
}

/* ------------------------------------------------------------------ */
/* Envío                                                                */
/* ------------------------------------------------------------------ */

function abrir(host: string, puerto: number, conTls: boolean): Promise<net.Socket> {
  return new Promise((resolver, rechazar) => {
    const socket = conTls
      ? tls.connect({ host, port: puerto, servername: host }, () => resolver(socket))
      : net.connect({ host, port: puerto }, () => resolver(socket));
    socket.once("error", rechazar);
  });
}

function elevarATls(socket: net.Socket, host: string): Promise<net.Socket> {
  return new Promise((resolver, rechazar) => {
    const seguro = tls.connect({ socket, servername: host }, () => resolver(seguro));
    seguro.once("error", rechazar);
  });
}

async function conversar(c: Correo) {
  const host = process.env.SMTP_HOST!;
  const puerto = Number(process.env.SMTP_PORT || 465);
  const usuario = process.env.SMTP_USER!;
  const clave = process.env.SMTP_PASSWORD!;
  const sinTls = process.env.SMTP_SIN_TLS === "1";
  const remitente = direccion(process.env.SMTP_FROM || `MineBlast Control <${usuario}>`);
  const tlsDirecto = !sinTls && puerto === 465;

  const canal = new Canal();
  canal.conectar(await abrir(host, puerto, tlsDirecto));

  try {
    await canal.comando(null, [220]);
    const ehlo = `EHLO ${os.hostname().replace(/[^a-z0-9.-]/gi, "") || "mineblast"}`;
    let saludo = await canal.comando(ehlo, [250]);

    if (!tlsDirecto && !sinTls) {
      if (!/STARTTLS/i.test(saludo.texto)) {
        throw new Error("El servidor de correo no ofrece STARTTLS; la contraseña se enviaría sin cifrar.");
      }
      await canal.comando("STARTTLS", [220]);
      canal.soltar();
      canal.conectar(await elevarATls(canal.socket, host));
      saludo = await canal.comando(ehlo, [250]);
    }

    const credencial = Buffer.from(`\u0000${usuario}\u0000${clave}`, "utf8").toString("base64");
    await canal.comando(`AUTH PLAIN ${credencial}`, [235], true);
    await canal.comando(`MAIL FROM:<${remitente.correo}>`, [250]);
    await canal.comando(`RCPT TO:<${c.para}>`, [250, 251]);
    await canal.comando("DATA", [354]);
    await canal.comando(construirMensaje(remitente, c) + "\r\n.", [250]);
    canal.socket.write("QUIT\r\n");
  } finally {
    canal.soltar();
    canal.socket.end();
  }
}

export async function enviarCorreo(c: Correo): Promise<ResultadoEnvio> {
  if (!correoConfigurado()) {
    return { enviado: false, motivo: "El envío de correos no está configurado (SMTP_HOST, SMTP_USER y SMTP_PASSWORD)." };
  }
  if (!esCorreoValido(c.para)) {
    return { enviado: false, motivo: "La cuenta no tiene un correo válido." };
  }

  let temporizador: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      conversar(c),
      new Promise((_, rechazar) => {
        temporizador = setTimeout(() => rechazar(new Error("El servidor de correo no respondió a tiempo.")), TIEMPO_MAXIMO_MS);
      }),
    ]);
    return { enviado: true };
  } catch (error) {
    const motivo = error instanceof Error ? error.message : String(error);
    console.error("Error enviando correo:", motivo);
    return { enviado: false, motivo };
  } finally {
    clearTimeout(temporizador);
  }
}

/* ------------------------------------------------------------------ */
/* Plantillas                                                           */
/* ------------------------------------------------------------------ */

export const escapar = (t: string) =>
  t.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export function urlAcceso(): string {
  return (process.env.MINEBLAST_URL_PUBLICA || "http://localhost:3000").replace(/\/$/, "") + "/login";
}

export function formatoVencimiento(iso: string): string {
  return new Intl.DateTimeFormat("es-CL", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: process.env.MINEBLAST_ZONA_HORARIA || "America/Santiago",
  }).format(new Date(iso));
}

/* Texto que el administrador puede copiar o enviar por correo. */
export function mensajeClaveTemporal(d: { nombre: string; usuario: string; password: string; expira: string; nueva: boolean }) {
  const asunto = d.nueva ? "Tu cuenta de MineBlast Control" : "Tu nueva clave temporal de MineBlast Control";
  const vence = formatoVencimiento(d.expira);
  const url = urlAcceso();

  const texto = [
    `Hola ${d.nombre}:`,
    "",
    d.nueva
      ? "Se creó tu cuenta en MineBlast Control, el sistema de control y trazabilidad de explosivos de Holesteck en Mina Tránsito."
      : "El administrador del sistema te asignó una nueva clave temporal de acceso a MineBlast Control.",
    "",
    `Usuario: ${d.usuario}`,
    `Clave temporal: ${d.password}`,
    `Vence: ${vence}`,
    "",
    `Ingresa en ${url}. Al entrar se te pedirá crear tu propia contraseña.`,
    "",
    "No compartas esta clave. Si no solicitaste este acceso, avisa al administrador del sistema.",
    "",
    "Holesteck Ltda. · MineBlast Control",
  ].join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#f3f4f6;font-family:Segoe UI,Arial,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e5e7eb">
<tr><td style="background:#161b22;padding:22px 32px;border-bottom:3px solid #f26b12">
<span style="font-size:20px;font-weight:700;color:#ffffff;letter-spacing:.5px">MINE<span style="color:#f26b12">BLAST</span></span>
<span style="display:block;font-size:10px;letter-spacing:5px;color:#9ca3af;margin-top:2px">CONTROL</span></td></tr>
<tr><td style="padding:30px 32px">
<p style="margin:0 0 14px;font-size:16px">Hola ${escapar(d.nombre)}:</p>
<p style="margin:0 0 22px;font-size:14px;line-height:22px;color:#4b5563">${
    d.nueva
      ? "Se creó tu cuenta en <b>MineBlast Control</b>, el sistema de control y trazabilidad de explosivos de Holesteck en Mina Tránsito."
      : "El administrador del sistema te asignó una nueva clave temporal de acceso a <b>MineBlast Control</b>."
  }</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px">
<tr><td style="padding:16px 20px;font-size:13px;color:#6b7280">Usuario<br><span style="font-family:Consolas,monospace;font-size:16px;color:#111827">${escapar(d.usuario)}</span></td></tr>
<tr><td style="padding:0 20px 16px;font-size:13px;color:#6b7280">Clave temporal<br><span style="font-family:Consolas,monospace;font-size:20px;font-weight:700;letter-spacing:1px;color:#111827">${escapar(d.password)}</span></td></tr>
<tr><td style="padding:0 20px 16px;font-size:13px;color:#b45309">Vence: ${escapar(vence)}</td></tr>
</table>
<p style="margin:26px 0"><a href="${escapar(url)}" style="background:#f26b12;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 26px;border-radius:6px;display:inline-block">Ingresar a MineBlast Control</a></p>
<p style="margin:0;font-size:13px;line-height:20px;color:#6b7280">Al ingresar se te pedirá crear tu propia contraseña. No compartas esta clave; si no solicitaste este acceso, avisa al administrador del sistema.</p>
</td></tr>
<tr><td style="padding:16px 32px;background:#f9fafb;border-top:1px solid #e5e7eb;font-size:12px;color:#9ca3af">Holesteck Ltda. · Mensaje automático de MineBlast Control</td></tr>
</table></td></tr></table></body></html>`;

  return { asunto, texto, html };
}
