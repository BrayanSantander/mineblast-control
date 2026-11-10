/*
 * Control de acceso del lado del servidor.
 *
 * Cada Route Handler llama a `requerirPermiso` antes de leer o escribir
 * datos. Se verifica, en este orden:
 *   1. que exista una cookie de sesión con firma válida y no vencida;
 *   2. que la sesión no haya sido cerrada o revocada en la base de datos;
 *   3. que el usuario siga activo;
 *   4. que haya cambiado su clave temporal y activado el segundo factor si su rol lo exige;
 *   5. que su rol actual tenga el permiso exigido.
 * Si algo falla se responde 401 (sin sesión) o 403 (sin permiso) y el
 * intento denegado queda en la auditoría.
 */

import { NextRequest, NextResponse } from "next/server";

import { aSesion, registrarAuditoria, sesionVigente, type UsuarioSesion } from "@/lib/cuentas";
import { COOKIE_SESION, leerSesionFirmada } from "@/lib/seguridad";
import type { Permiso } from "@/lib/usuarios";

type Resultado = { usuario: UsuarioSesion; respuesta?: undefined } | { usuario?: undefined; respuesta: NextResponse };

export async function obtenerSesion(request: NextRequest): Promise<UsuarioSesion | null> {
  const carga = leerSesionFirmada(request.cookies.get(COOKIE_SESION)?.value);
  if (!carga) return null;

  const fila = await sesionVigente(carga.sid, carga.uid);
  if (!fila) return null;

  return aSesion(fila, carga.sid, carga.exp);
}

export async function requerirSesion(request: NextRequest): Promise<Resultado> {
  const usuario = await obtenerSesion(request);

  if (!usuario) {
    return {
      respuesta: NextResponse.json(
        { error: "Sesión no válida o vencida. Ingresa nuevamente.", codigo: "NO_AUTENTICADO" },
        { status: 401 }
      ),
    };
  }

  return { usuario };
}

export async function requerirPermiso(request: NextRequest, ...permisos: Permiso[]): Promise<Resultado> {
  const r = await requerirSesion(request);
  if (r.respuesta) return r;

  const usuario = r.usuario;

  if (usuario.debeCambiarPassword) {
    return {
      respuesta: NextResponse.json(
        { error: "Debes cambiar tu contraseña antes de continuar.", codigo: "CAMBIO_PASSWORD" },
        { status: 403 }
      ),
    };
  }

  if (usuario.debeActivarMfa) {
    return {
      respuesta: NextResponse.json(
        { error: "Tu perfil exige verificación en dos pasos. Actívala antes de continuar.", codigo: "MFA_PENDIENTE" },
        { status: 403 }
      ),
    };
  }

  // Basta con tener uno de los permisos indicados.
  if (permisos.length > 0 && !permisos.some((p) => usuario.permisos.includes(p))) {
    await registrarAuditoria(
      usuario.usuario,
      "ACCESO_DENEGADO",
      "API",
      null,
      `${request.method} ${request.nextUrl.pathname} requiere ${permisos.join(" o ")}`
    );

    return {
      respuesta: NextResponse.json(
        { error: "Tu perfil no tiene permiso para realizar esta acción.", codigo: "SIN_PERMISO" },
        { status: 403 }
      ),
    };
  }

  return { usuario };
}
