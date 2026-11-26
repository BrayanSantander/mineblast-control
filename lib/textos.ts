/*
 * Textos para el usuario: traduce los códigos internos de la auditoría
 * a lenguaje del negocio. Los códigos se conservan en la base de datos.
 */

const ACCIONES: Record<string, string> = {
  LOGIN: "Inicio de sesión",
  LOGOUT: "Cierre de sesión",
  LOGIN_FALLIDO: "Ingreso fallido",
  LOGIN_BLOQUEADO: "Ingreso con cuenta bloqueada",
  CUENTA_BLOQUEADA: "Cuenta bloqueada",
  ACCESO_DENEGADO: "Acceso no permitido",
  CAMBIO_PASSWORD: "Cambio de contraseña",
  CAMBIO_PASSWORD_FALLIDO: "Cambio de contraseña fallido",
  CREAR: "Registro de vale",
  DESPACHO: "Despacho",
  DESPACHO_VALE: "Despacho de vale",
  DESPACHAR_VALE: "Despacho de vale",
  REABASTECIMIENTO: "Ingreso de explosivos",
  DEVOLUCION: "Devolución",
  CONCILIACION: "Conciliación",
  CONCILIACION_INVENTARIO: "Conciliación de inventario",
  ANULAR_VALE: "Anulación de vale",
  CERRAR_VALE: "Cierre de vale",
  AJUSTE_CONCILIACION: "Ajuste de inventario",
  SINCRONIZACION: "Envío a la central",
  CREAR_USUARIO: "Cuenta creada",
  ACTUALIZAR_USUARIO: "Cuenta modificada",
  ACTIVAR_USUARIO: "Cuenta activada",
  DESACTIVAR_USUARIO: "Cuenta desactivada",
  DESBLOQUEAR_USUARIO: "Cuenta desbloqueada",
  RESTABLECER_PASSWORD: "Contraseña restablecida",
  CLAVE_TEMPORAL: "Clave temporal generada",
  CLAVE_ENVIADA_CORREO: "Clave enviada por correo",
  CLAVE_CORREO_FALLIDO: "Correo de clave no enviado",
  SOLICITUD_CLAVE: "Solicitud de clave",
  SOLICITUD_DESCARTADA: "Solicitud descartada",
  MFA_INICIADO: "Verificación en dos pasos: clave generada",
  MFA_ACTIVADO: "Verificación en dos pasos activada",
  MFA_FALLIDO: "Código de verificación incorrecto",
  MFA_RESTABLECIDO: "Verificación en dos pasos restablecida",
  SESION_INACTIVA: "Sesión cerrada por inactividad",
  VERIFICAR_AUDITORIA: "Verificación de integridad de la auditoría",
  AUDITORIA_ALTERADA: "Alteración de la auditoría detectada",
};

const ENTIDADES: Record<string, string> = {
  SESION: "Sesión",
  USUARIO: "Cuenta",
  VALE: "Vale",
  VALES: "Vales",
  MOVIMIENTO: "Movimiento",
  MOVIMIENTOS_INVENTARIO: "Movimiento",
  INVENTARIO: "Inventario",
  CONCILIACION: "Conciliación",
  SINCRONIZACION: "Envío a la central",
  API: "API",
  AUDITORIA: "Auditoría",
};

const humanizar = (c: string) => {
  const t = c.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export const nombreAccion = (c: string) => ACCIONES[c] ?? humanizar(c);
export const nombreEntidad = (c: string) => ENTIDADES[c] ?? humanizar(c);

/* Reemplaza códigos internos que aparecen dentro del detalle. */
export function detalleLegible(d: string | null): string {
  if (!d) return "—";
  return d
    .replace(/Estado OK:/g, "Envío completo:")
    .replace(/Estado PARCIAL:/g, "Envío parcial:")
    .replace(/Estado SIN_CONEXION:/g, "Sin conexión con la central:")
    .replace(/(\d+) con error/g, "$1 pendiente(s)")
    .replace(/AJUSTE_SALIDA/g, "Salida por ajuste")
    .replace(/AJUSTE_ENTRADA/g, "Entrada por ajuste")
    .replace(/\(JEFE_TURNO\)/g, "(Jefe de turno)")
    .replace(/\(POLVORIN\)/g, "(Encargado de polvorín)")
    .replace(/\(SUPERVISOR\)/g, "(Supervisor)")
    .replace(/\(ADMINISTRADOR\)/g, "(Administrador)")
    .replace(/: vence \d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "")
    .replace(/\bUSR-\d+ /g, "")
    .replace(/: correo$/, ": se actualizó el correo")
    .replace(/: rol ([A-Z_]+) → ([A-Z_]+)/, ": cambio de rol");
}
