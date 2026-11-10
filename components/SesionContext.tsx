"use client";

import { createContext, useContext } from "react";

import type { UsuarioSesion } from "@/lib/sesion";

/*
 * Sesión del usuario disponible para todas las pantallas. La carga
 * AppShell. Ocultar un botón es solo comodidad: la verificación real
 * del permiso se hace en el servidor (lib/autorizacion.ts).
 */
export const SesionContext = createContext<UsuarioSesion | null>(null);

export function useSesion() {
  return useContext(SesionContext);
}

export function usePermiso(permiso: string) {
  const sesion = useContext(SesionContext);
  return Boolean(sesion?.permisos.includes(permiso));
}
