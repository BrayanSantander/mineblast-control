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

export function tienePermiso(permisos: string[], permiso: string) {
  return permisos.includes(permiso);
}
