/*
 * Utilidades de sesión para el navegador.
 * No contienen secretos: solo consultan /api/auth/session.
 */

export type UsuarioSesion = {
  id: string;
  nombre: string;
  usuario: string;
  rol: string;
  cargo: string;
  permisos: string[];
  debeCambiarPassword?: boolean;
  mfaActivo?: boolean;
  debeActivarMfa?: boolean;
  expira?: number;
};

export async function obtenerSesionCliente(): Promise<{
  autenticado: boolean;
  usuario: UsuarioSesion | null;
  sinRespuesta?: boolean; // red caída o navegación interrumpida: no implica sesión cerrada
}> {
  try {
    const response = await fetch("/api/auth/session", { cache: "no-store" });

    if (!response.ok) {
      return { autenticado: false, usuario: null };
    }

    const json = await response.json();

    return {
      autenticado: Boolean(json.autenticado),
      usuario: json.usuario ?? null,
    };
  } catch (error) {
    console.warn("No fue posible consultar la sesión:", error);
    return { autenticado: false, usuario: null, sinRespuesta: true };
  }
}

/*
 * Última sesión confirmada por el servidor, recordada en este equipo para
 * poder abrir la app sin señal (modo sin conexión). Solo guarda lo que la
 * pantalla necesita (nombre, rol, permisos y vencimiento), nunca el token:
 * la cookie de sesión sigue siendo HttpOnly y la API la exige en cada
 * solicitud, así que esto no da acceso a datos del servidor. Se usa solo
 * cuando el servidor no responde y mientras la sesión no haya vencido; se
 * borra al cerrar sesión o cuando el servidor dice que no hay sesión.
 */
const CLAVE_SESION_LOCAL = "mineblast.sesion-sin-conexion";

export function recordarSesionLocal(u: UsuarioSesion) {
  try {
    const { id, nombre, usuario, rol, cargo, permisos, expira, debeCambiarPassword, debeActivarMfa } = u;
    localStorage.setItem(CLAVE_SESION_LOCAL, JSON.stringify({ id, nombre, usuario, rol, cargo, permisos, expira, debeCambiarPassword, debeActivarMfa }));
  } catch {
    /* almacenamiento no disponible: el modo sin conexión no podrá abrir la app desde cero */
  }
}

export function sesionLocalVigente(ahora = Date.now()): UsuarioSesion | null {
  try {
    const u = JSON.parse(localStorage.getItem(CLAVE_SESION_LOCAL) ?? "null") as UsuarioSesion | null;
    if (!u || !u.expira || u.expira * 1000 <= ahora || u.debeCambiarPassword || u.debeActivarMfa) return null;
    return u;
  } catch {
    return null;
  }
}

export function olvidarSesionLocal() {
  try {
    localStorage.removeItem(CLAVE_SESION_LOCAL);
  } catch {
    /* nada que borrar */
  }
}

export function tienePermiso(permisos: string[], permiso: string) {
  return permisos.includes(permiso);
}
