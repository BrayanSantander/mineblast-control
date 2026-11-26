/*
 * Cuentas de usuario, sesiones y bloqueo por intentos fallidos.
 * Todo se guarda en la base operacional (SQLite local o PostgreSQL en la nube).
 */

import { randomInt, randomUUID } from "node:crypto";

import db from "@/lib/database";
import {
  cifrar,
  descifrar,
  DURACION_SESION_SEG,
  generarSecretoTotp,
  hashPassword,
  mfaObligatorio,
  minutosInactividad,
  necesitaRehash,
  uriTotp,
  verificarPassword,
  verificarTotp,
} from "@/lib/seguridad";
import { obtenerPermisos, type Permiso, type RolUsuario } from "@/lib/usuarios";

export const MAX_INTENTOS = 5;
export const MINUTOS_BLOQUEO = 15;

/* Vigencia de las claves temporales que entrega el administrador. */
export const HORAS_CLAVE_TEMPORAL = Math.max(1, Number(process.env.MINEBLAST_HORAS_CLAVE_TEMPORAL) || 72);

/* Las tablas y las cuentas iniciales se crean en lib/esquema.ts. */

/* ------------------------------------------------------------------ */

export type FilaUsuario = {
  id: string;
  usuario: string;
  nombre: string;
  cargo: string | null;
  correo: string | null;
  rol: RolUsuario;
  password_hash: string;
  password_temporal_expira: string | null;
  activo: number;
  debe_cambiar_password: number;
  intentos_fallidos: number;
  bloqueado_hasta: string | null;
  ultimo_acceso: string | null;
  mfa_secreto: string | null;
  mfa_activo: number;
  mfa_ultimo_paso: number | null;
  creado_en: string;
};

export type UsuarioSesion = {
  id: string;
  usuario: string;
  nombre: string;
  cargo: string;
  rol: RolUsuario;
  permisos: Permiso[];
  debeCambiarPassword: boolean;
  mfaActivo: boolean;
  debeActivarMfa: boolean;
  sid: string;
  expira: number;
};

export function aSesion(u: FilaUsuario, sid: string, expira: number): UsuarioSesion {
  return {
    id: u.id,
    usuario: u.usuario,
    nombre: u.nombre,
    cargo: u.cargo ?? "",
    rol: u.rol,
    permisos: obtenerPermisos(u.rol),
    debeCambiarPassword: u.debe_cambiar_password === 1,
    mfaActivo: u.mfa_activo === 1,
    debeActivarMfa: mfaObligatorio(u.rol) && u.mfa_activo !== 1,
    sid,
    expira,
  };
}

export async function buscarPorUsuario(usuario: string): Promise<FilaUsuario | undefined> {
  return (await db.uno("SELECT * FROM usuario WHERE LOWER(usuario) = LOWER(?)", usuario.trim())) as FilaUsuario | undefined;
}

export async function buscarPorId(id: string): Promise<FilaUsuario | undefined> {
  return (await db.uno("SELECT * FROM usuario WHERE id = ?", id)) as FilaUsuario | undefined;
}

export async function registrarAuditoria(usuario: string, accion: string, entidad: string, registroId: number | null, detalle: string) {
  (await db.ejecutar(`INSERT INTO auditoria (registro_uuid, usuario, accion, entidad, registro_id, detalle) VALUES (?, ?, ?, ?, ?, ?)`, randomUUID(), usuario, accion, entidad, registroId, detalle));
}

/* ------------------------------------------------------------------ */
/* Autenticación                                                        */
/* ------------------------------------------------------------------ */

export type ResultadoLogin =
  | { ok: true; usuario: FilaUsuario }
  | {
      ok: false;
      motivo: "CREDENCIALES" | "BLOQUEADO" | "INACTIVO" | "TEMPORAL_VENCIDA" | "MFA_REQUERIDO" | "MFA_INVALIDO";
      minutos?: number;
    };

const ahoraIso = () => new Date().toISOString();

/*
 * Suma un intento fallido de forma atómica (sirve aunque lleguen muchos
 * intentos en paralelo) y bloquea la cuenta al llegar a MAX_INTENTOS.
 */
async function registrarFallo(fila: FilaUsuario, motivo: string): Promise<ResultadoLogin> {
  const r = await db.uno<{ intentos_fallidos: number }>(
    `UPDATE usuario SET intentos_fallidos = intentos_fallidos + 1, actualizado_en = ? WHERE id = ? RETURNING intentos_fallidos`,
    ahoraIso(),
    fila.id
  );
  const intentos = Number(r?.intentos_fallidos ?? MAX_INTENTOS);
  const bloquear = intentos >= MAX_INTENTOS;
  if (bloquear) {
    await db.ejecutar(
      `UPDATE usuario SET intentos_fallidos = 0, bloqueado_hasta = ?, actualizado_en = ? WHERE id = ?`,
      new Date(Date.now() + MINUTOS_BLOQUEO * 60000).toISOString(),
      ahoraIso(),
      fila.id
    );
  }
  await registrarAuditoria(
    fila.usuario,
    bloquear ? "CUENTA_BLOQUEADA" : "LOGIN_FALLIDO",
    "SESION",
    null,
    bloquear ? `Bloqueo de ${MINUTOS_BLOQUEO} min tras ${MAX_INTENTOS} intentos` : `${motivo} (intento ${intentos})`
  );
  if (bloquear) return { ok: false, motivo: "BLOQUEADO", minutos: MINUTOS_BLOQUEO };
  return { ok: false, motivo: motivo.startsWith("Código") ? "MFA_INVALIDO" : "CREDENCIALES" };
}

/*
 * Verifica usuario, contraseña y, si la cuenta tiene segundo factor, el
 * código TOTP. Un código incorrecto cuenta como intento fallido, igual que
 * una contraseña incorrecta, para que no se pueda adivinar por fuerza bruta.
 */
/* Claves que fueron públicas (documentación del prototipo v11). */
const CLAVES_DEL_PROTOTIPO = ["mineblast123"];

export async function autenticar(usuario: string, password: string, codigo?: string): Promise<ResultadoLogin> {
  const fila = await buscarPorUsuario(usuario);

  if (!fila) {
    // Mismo tiempo de respuesta aproximado aunque el usuario no exista.
    verificarPassword(password, "scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(86) + "==");
    await registrarAuditoria(usuario.slice(0, 60) || "(vacío)", "LOGIN_FALLIDO", "SESION", null, "Usuario inexistente");
    return { ok: false, motivo: "CREDENCIALES" };
  }

  if (fila.bloqueado_hasta && new Date(fila.bloqueado_hasta).getTime() > Date.now()) {
    const minutos = Math.ceil((new Date(fila.bloqueado_hasta).getTime() - Date.now()) / 60000);
    await registrarAuditoria(fila.usuario, "LOGIN_BLOQUEADO", "SESION", null, "Intento durante bloqueo temporal");
    return { ok: false, motivo: "BLOQUEADO", minutos };
  }

  if (!verificarPassword(password, fila.password_hash)) {
    return registrarFallo(fila, "Contraseña incorrecta");
  }

  if (fila.activo !== 1) {
    await registrarAuditoria(fila.usuario, "LOGIN_FALLIDO", "SESION", null, "Cuenta desactivada");
    return { ok: false, motivo: "INACTIVO" };
  }

  if (
    fila.debe_cambiar_password === 1 &&
    fila.password_temporal_expira &&
    new Date(fila.password_temporal_expira).getTime() <= Date.now()
  ) {
    await registrarAuditoria(fila.usuario, "LOGIN_FALLIDO", "SESION", null, "Clave temporal vencida");
    return { ok: false, motivo: "TEMPORAL_VENCIDA" };
  }

  if (fila.mfa_activo === 1 && fila.mfa_secreto) {
    if (!codigo) return { ok: false, motivo: "MFA_REQUERIDO" };
    const paso = verificarTotp(descifrar(fila.mfa_secreto), codigo, fila.mfa_ultimo_paso);
    // El paso usado se guarda solo si es posterior al último: un código ya usado no sirve dos veces.
    const aceptado =
      paso !== null &&
      (
        await db.ejecutar(
          `UPDATE usuario SET mfa_ultimo_paso = ? WHERE id = ? AND (mfa_ultimo_paso IS NULL OR mfa_ultimo_paso < ?)`,
          paso,
          fila.id,
          paso
        )
      ).cambios === 1;
    if (!aceptado) return registrarFallo(fila, "Código de verificación incorrecto");
  }

  await db.ejecutar(
    `UPDATE usuario SET intentos_fallidos = 0, bloqueado_hasta = NULL, ultimo_acceso = ?, actualizado_en = ? WHERE id = ?`,
    ahoraIso(),
    ahoraIso(),
    fila.id
  );

  // Clave pública del prototipo (bases creadas con versiones anteriores): sirve solo para fijar una nueva.
  if (fila.debe_cambiar_password !== 1 && CLAVES_DEL_PROTOTIPO.includes(password)) {
    await db.ejecutar(`UPDATE usuario SET debe_cambiar_password = 1, actualizado_en = ? WHERE id = ?`, ahoraIso(), fila.id);
    await registrarAuditoria(fila.usuario, "CAMBIO_OBLIGADO", "SESION", null, "Ingreso con la clave pública del prototipo: debe fijar una nueva");
    fila.debe_cambiar_password = 1;
  }

  // Hash con parámetros antiguos: se recalcula con los vigentes ahora que se conoce la clave.
  if (necesitaRehash(fila.password_hash)) {
    await db.ejecutar(`UPDATE usuario SET password_hash = ? WHERE id = ?`, hashPassword(password), fila.id);
  }

  return { ok: true, usuario: fila };
}

export async function crearSesion(usuarioId: string, agente: string | null, ip: string | null = null) {
  const sid = randomUUID();
  const exp = Math.floor(Date.now() / 1000) + DURACION_SESION_SEG;
  await db.ejecutar(
    `INSERT INTO sesion (sid, usuario_id, expira_en, agente, ip, ultimo_uso) VALUES (?, ?, ?, ?, ?, ?)`,
    sid,
    usuarioId,
    new Date(exp * 1000).toISOString(),
    agente?.slice(0, 200) ?? null,
    ip?.slice(0, 64) ?? null,
    ahoraIso()
  );
  return { sid, exp };
}

/*
 * Sesión vigente: firmada, no revocada, no vencida (8 h) y usada hace menos
 * del límite de inactividad del rol (60 min; 30 min para Supervisor y
 * Administrador). El último uso se registra como máximo una vez por minuto.
 */
export async function sesionVigente(sid: string, usuarioId: string): Promise<FilaUsuario | null> {
  const s = (await db.uno(`SELECT revocada_en, expira_en, usuario_id, creada_en, ultimo_uso FROM sesion WHERE sid = ?`, sid)) as
    | { revocada_en: string | null; expira_en: string; usuario_id: string; creada_en: string; ultimo_uso: string | null }
    | undefined;

  if (!s || s.revocada_en || s.usuario_id !== usuarioId || new Date(s.expira_en).getTime() <= Date.now()) {
    return null;
  }

  const u = await buscarPorId(usuarioId);
  if (!u || u.activo !== 1) return null;

  const ultimo = s.ultimo_uso ? new Date(s.ultimo_uso).getTime() : new Date(s.creada_en.replace(" ", "T") + (s.creada_en.endsWith("Z") ? "" : "Z")).getTime();
  const limite = minutosInactividad(u.rol) * 60_000;
  if (Number.isFinite(ultimo) && Date.now() - ultimo > limite) {
    await db.ejecutar(`UPDATE sesion SET revocada_en = ? WHERE sid = ? AND revocada_en IS NULL`, ahoraIso(), sid);
    await registrarAuditoria(u.usuario, "SESION_INACTIVA", "SESION", null, `Sesión cerrada por ${minutosInactividad(u.rol)} min de inactividad`);
    return null;
  }
  if (!Number.isFinite(ultimo) || Date.now() - ultimo > 60_000) {
    await db.ejecutar(`UPDATE sesion SET ultimo_uso = ? WHERE sid = ?`, ahoraIso(), sid);
  }
  return u;
}

export async function revocarSesion(sid: string) {
  (await db.ejecutar(`UPDATE sesion SET revocada_en = ? WHERE sid = ? AND revocada_en IS NULL`, ahoraIso(), sid));
}

export async function revocarSesionesDeUsuario(usuarioId: string, exceptoSid?: string) {
  (await db.ejecutar(`UPDATE sesion SET revocada_en = ? WHERE usuario_id = ? AND revocada_en IS NULL AND sid <> ?`, ahoraIso(),
    usuarioId,
    exceptoSid ?? ""));
}

/* Contraseña definitiva elegida por el titular. */
export async function cambiarPassword(usuarioId: string, nueva: string) {
  (await db.ejecutar(`UPDATE usuario SET password_hash = ?, debe_cambiar_password = 0, password_temporal_expira = NULL,
            intentos_fallidos = 0, bloqueado_hasta = NULL, actualizado_en = ? WHERE id = ?`, hashPassword(nueva), ahoraIso(), usuarioId));
}

/*
 * Clave temporal aleatoria con formato legible (XXXX-XXXX-XXXX). Excluye
 * caracteres que se confunden al dictarla o copiarla (0/O, 1/l/I).
 */
const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

export function generarPasswordTemporal(): string {
  for (;;) {
    const cuerpo = Array.from({ length: 12 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("");
    if (/[A-Za-z]/.test(cuerpo) && /\d/.test(cuerpo)) {
      return `${cuerpo.slice(0, 4)}-${cuerpo.slice(4, 8)}-${cuerpo.slice(8)}`;
    }
  }
}

/*
 * Asigna una clave temporal: vence en HORAS_CLAVE_TEMPORAL, obliga a
 * cambiarla al ingresar, desbloquea la cuenta y cierra sus sesiones.
 */
export async function asignarPasswordTemporal(usuarioId: string) {
  const password = generarPasswordTemporal();
  const expira = new Date(Date.now() + HORAS_CLAVE_TEMPORAL * 3600_000).toISOString();
  (await db.ejecutar(`UPDATE usuario SET password_hash = ?, debe_cambiar_password = 1, password_temporal_expira = ?,
            intentos_fallidos = 0, bloqueado_hasta = NULL, actualizado_en = ? WHERE id = ?`, hashPassword(password), expira, ahoraIso(), usuarioId));
  await revocarSesionesDeUsuario(usuarioId);
  return { password, expira };
}

/* ------------------------------------------------------------------ */
/* Administración                                                       */
/* ------------------------------------------------------------------ */

export async function listarUsuarios() {
  return (await db.todos(`SELECT u.id, u.usuario, u.nombre, u.cargo, u.correo, u.rol, u.activo, u.debe_cambiar_password, u.mfa_activo,
              u.password_temporal_expira, u.bloqueado_hasta, u.ultimo_acceso, u.creado_en,
              (SELECT COUNT(*) FROM sesion s WHERE s.usuario_id = u.id AND s.revocada_en IS NULL AND s.expira_en > ?) AS sesiones_activas
         FROM usuario u
        ORDER BY u.activo DESC, u.nombre`, ahoraIso()));
}

export async function siguienteIdUsuario(): Promise<string> {
  const fila = (await db.uno(`SELECT id FROM usuario WHERE id LIKE 'USR-%' ORDER BY id DESC LIMIT 1`)) as
    | { id: string }
    | undefined;
  const n = fila ? Number(fila.id.slice(4)) + 1 : 1;
  return `USR-${String(n).padStart(3, "0")}`;
}

/* Crea la cuenta con una clave temporal generada por el sistema. */
export async function crearUsuario(datos: { usuario: string; nombre: string; cargo: string; correo: string; rol: RolUsuario }) {
  const id = await siguienteIdUsuario();
  const password = generarPasswordTemporal();
  const expira = new Date(Date.now() + HORAS_CLAVE_TEMPORAL * 3600_000).toISOString();
  (await db.ejecutar(`INSERT INTO usuario (id, usuario, nombre, cargo, correo, rol, password_hash, debe_cambiar_password, password_temporal_expira)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`, id,
    datos.usuario.trim(),
    datos.nombre.trim(),
    datos.cargo.trim(),
    datos.correo.trim().toLowerCase() || null,
    datos.rol,
    hashPassword(password),
    expira));
  return { id, password, expira };
}

export async function actualizarUsuario(
  id: string,
  cambios: { nombre?: string; cargo?: string; correo?: string; rol?: RolUsuario; activo?: boolean }
) {
  const u = await buscarPorId(id);
  if (!u) return false;
  (await db.ejecutar(`UPDATE usuario SET nombre = ?, cargo = ?, correo = ?, rol = ?, activo = ?, actualizado_en = ? WHERE id = ?`, cambios.nombre?.trim() || u.nombre,
    cambios.cargo?.trim() ?? u.cargo,
    cambios.correo === undefined ? u.correo : cambios.correo.trim().toLowerCase() || null,
    cambios.rol ?? u.rol,
    cambios.activo === undefined ? u.activo : cambios.activo ? 1 : 0,
    ahoraIso(),
    id));
  if (cambios.activo === false || (cambios.rol && cambios.rol !== u.rol)) {
    await revocarSesionesDeUsuario(id);
  }
  return true;
}

export async function desbloquearUsuario(id: string) {
  (await db.ejecutar(`UPDATE usuario SET intentos_fallidos = 0, bloqueado_hasta = NULL, actualizado_en = ? WHERE id = ?`, ahoraIso(),
    id));
}

export async function contarAdministradoresActivos(): Promise<number> {
  return ((await db.uno(`SELECT COUNT(*) AS n FROM usuario WHERE rol = 'ADMINISTRADOR' AND activo = 1`)) as { n: number }).n;
}

/* ------------------------------------------------------------------ */
/* Solicitudes de clave temporal («¿Olvidaste tu contraseña?»)          */
/* ------------------------------------------------------------------ */

/*
 * Registra la solicitud solo si la cuenta existe y está activa, y como
 * máximo una pendiente por cuenta. Quien la pide siempre recibe la misma
 * respuesta, para no revelar qué usuarios existen.
 */
export async function registrarSolicitud(usuarioIngresado: string): Promise<{ creada: boolean; usuario?: FilaUsuario }> {
  const u = await buscarPorUsuario(usuarioIngresado);
  if (!u || u.activo !== 1) {
    await registrarAuditoria(usuarioIngresado.slice(0, 60) || "(vacío)", "SOLICITUD_CLAVE", "USUARIO", null, "Cuenta inexistente o inactiva: no se registra");
    return { creada: false };
  }
  const pendiente = (await db.uno(`SELECT id FROM solicitud_acceso WHERE usuario_id = ? AND estado = 'PENDIENTE'`, u.id));
  if (pendiente) return { creada: false, usuario: u };

  (await db.ejecutar(`INSERT INTO solicitud_acceso (usuario_id) VALUES (?)`, u.id));
  await registrarAuditoria(u.usuario, "SOLICITUD_CLAVE", "USUARIO", null, "Solicita clave temporal desde la pantalla de acceso");
  return { creada: true, usuario: u };
}

export async function listarSolicitudesPendientes() {
  return (await db.todos(`SELECT s.id, s.usuario_id, s.creada_en, u.usuario, u.nombre, u.correo, u.rol
         FROM solicitud_acceso s JOIN usuario u ON u.id = s.usuario_id
        WHERE s.estado = 'PENDIENTE'
        ORDER BY s.creada_en`));
}

export async function cerrarSolicitudes(usuarioId: string, estado: "ATENDIDA" | "DESCARTADA", admin: string) {
  return (await db.ejecutar(`UPDATE solicitud_acceso SET estado = ?, atendida_por = ?, atendida_en = ? WHERE usuario_id = ? AND estado = 'PENDIENTE'`, estado, admin, ahoraIso(), usuarioId)).cambios;
}

export async function correosDeAdministradores(): Promise<string[]> {
  return (
    (await db.todos(`SELECT correo FROM usuario WHERE rol = 'ADMINISTRADOR' AND activo = 1 AND correo IS NOT NULL`)) as {
      correo: string;
    }[]
  ).map((r) => r.correo);
}

/* ------------------------------------------------------------------ */
/* Segundo factor (TOTP)                                                */
/* ------------------------------------------------------------------ */

/*
 * Paso 1 del enrolamiento: genera un secreto nuevo y lo guarda cifrado,
 * todavía inactivo. Devuelve la clave para escribirla en la aplicación
 * autenticadora y el enlace otpauth:// (abre la aplicación en el teléfono).
 */
export async function iniciarMfa(usuarioId: string) {
  const u = await buscarPorId(usuarioId);
  if (!u) throw new Error("Usuario inexistente");
  if (u.mfa_activo === 1) return null;
  const secreto = generarSecretoTotp();
  await db.ejecutar(
    `UPDATE usuario SET mfa_secreto = ?, mfa_activo = 0, mfa_ultimo_paso = NULL, actualizado_en = ? WHERE id = ?`,
    cifrar(secreto),
    ahoraIso(),
    usuarioId
  );
  return { secreto, uri: uriTotp(secreto, u.usuario) };
}

/* Paso 2: el titular demuestra que su aplicación genera códigos válidos. */
export async function confirmarMfa(usuarioId: string, codigo: string): Promise<boolean> {
  const u = await buscarPorId(usuarioId);
  if (!u || !u.mfa_secreto || u.mfa_activo === 1) return false;
  const paso = verificarTotp(descifrar(u.mfa_secreto), codigo, null);
  if (paso === null) return false;
  await db.ejecutar(
    `UPDATE usuario SET mfa_activo = 1, mfa_ultimo_paso = ?, actualizado_en = ? WHERE id = ?`,
    paso,
    ahoraIso(),
    usuarioId
  );
  await registrarAuditoria(u.usuario, "MFA_ACTIVADO", "USUARIO", null, "Activa la verificación en dos pasos");
  return true;
}

/* Quita el segundo factor (teléfono perdido o cambio de equipo). Cierra sus sesiones. */
export async function restablecerMfa(usuarioId: string) {
  await db.ejecutar(
    `UPDATE usuario SET mfa_secreto = NULL, mfa_activo = 0, mfa_ultimo_paso = NULL, actualizado_en = ? WHERE id = ?`,
    ahoraIso(),
    usuarioId
  );
  await revocarSesionesDeUsuario(usuarioId);
}

