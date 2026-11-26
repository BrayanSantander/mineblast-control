"use client";

import Link from "next/link";
import { KeyRound, LogOut, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { listarPendientes } from "@/lib/cola-offline";
import { UsuarioSesion, olvidarSesionLocal } from "@/lib/sesion";
import { NOMBRE_ROL, type RolUsuario } from "@/lib/usuarios";

function iniciales(nombre: string) {
  return nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0]?.toUpperCase() ?? "")
    .join("");
}

/*
 * Panel del usuario en la barra lateral: identidad, rol, cambio de
 * contraseña y cierre de sesión (que revoca la sesión en el servidor).
 */
export default function UsuarioSesionPanel({ usuario }: { usuario: UsuarioSesion | null }) {
  const [cerrando, setCerrando] = useState(false);

  async function cerrarSesion() {
    // Los vales guardados sin conexión se envían con la sesión de quien los capturó.
    const pendientes = (await listarPendientes().catch(() => [])).filter((p) => p.usuario === usuario?.usuario).length;
    if (
      pendientes > 0 &&
      !window.confirm(
        `Tienes ${pendientes} vale(s) guardado(s) sin conexión que aún no llegan al servidor. ` +
          "Si cierras sesión se enviarán la próxima vez que ingreses en esta tablet. ¿Cerrar sesión de todas formas?"
      )
    ) {
      return;
    }
    setCerrando(true);
    // Evita que una verificación de sesión en curso redirija como "sesión expirada".
    (window as unknown as { __mineblastCerrando?: boolean }).__mineblastCerrando = true;
    olvidarSesionLocal();
    try {
      await fetch("/api/auth/logout", { method: "POST", cache: "no-store" });
    } finally {
      // Navegación completa: no queda estado de la sesión anterior en memoria.
      window.location.assign(new URL("/login?motivo=cerrada", window.location.origin));
    }
  }

  if (!usuario) {
    return (
      <div className="flex items-center gap-3 px-2 py-1.5" aria-busy="true">
        <div className="h-9 w-9 rounded-full bg-nav-hover" />
        <div className="space-y-1.5">
          <div className="h-2.5 w-24 rounded bg-nav-hover" />
          <div className="h-2 w-16 rounded bg-nav-hover" />
        </div>
      </div>
    );
  }

  const boton =
    "flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-nav-text transition-colors hover:bg-nav-hover hover:text-white disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="px-1 py-1">
      <div className="flex items-center gap-3 px-1">
        <div
          aria-hidden="true"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-nav-active text-xs font-semibold text-white ring-1 ring-nav-line"
        >
          {iniciales(usuario.nombre)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white" title={usuario.nombre}>{usuario.nombre}</p>
          <p className="truncate text-xs text-nav-muted">{NOMBRE_ROL[usuario.rol as RolUsuario] ?? usuario.cargo}</p>
        </div>
      </div>

      <div className="mt-2.5 flex gap-1 border-t border-nav-line pt-2">
        <Link href="/cuenta/contrasena" className={boton}>
          <KeyRound size={14} strokeWidth={1.8} />
          Contraseña
        </Link>
        <Link href="/cuenta/seguridad" className={boton}>
          <ShieldCheck size={14} strokeWidth={1.8} />
          2 pasos
        </Link>
        <button type="button" onClick={cerrarSesion} disabled={cerrando} className={boton} aria-label="Cerrar sesión">
          <LogOut size={14} strokeWidth={1.8} />
          {cerrando ? "Saliendo…" : "Cerrar sesión"}
        </button>
      </div>
    </div>
  );
}
