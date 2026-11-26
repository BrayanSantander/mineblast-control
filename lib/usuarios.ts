/*
 * Roles y permisos de MineBlast Control.
 *
 * Este archivo no accede a la base de datos: lo pueden importar tanto
 * el servidor como las pantallas. Las cuentas viven en la tabla
 * `usuarios` de SQLite (ver lib/cuentas.ts).
 *
 * Separación de funciones aplicada:
 * - Quien solicita un vale (Jefe de turno) no lo despacha.
 * - Quien cuenta el inventario (Polvorín) no aprueba el ajuste:
 *   el ajuste lo autoriza el Supervisor.
 * - El Administrador gestiona cuentas, pero no opera inventario.
 */

export type RolUsuario =
  | "JEFE_TURNO"
  | "POLVORIN"
  | "SUPERVISOR"
  | "ADMINISTRADOR";

export type Permiso =
  | "VER_DASHBOARD"
  | "CREAR_VALE"
  | "VER_VALES"
  | "ANULAR_VALE"
  | "DESPACHAR_VALE"
  | "VER_INVENTARIO"
  | "REABASTECER"
  | "REGISTRAR_DEVOLUCION"
  | "REGISTRAR_CONCILIACION"
  | "GENERAR_AJUSTE"
  | "SINCRONIZAR"
  | "VER_REPORTES"
  | "EXPORTAR_REPORTES"
  | "VER_AUDITORIA"
  | "ADMINISTRAR_USUARIOS";

export const ROLES: RolUsuario[] = [
  "JEFE_TURNO",
  "POLVORIN",
  "SUPERVISOR",
  "ADMINISTRADOR",
];

export const NOMBRE_ROL: Record<RolUsuario, string> = {
  JEFE_TURNO: "Jefe de turno",
  POLVORIN: "Encargado de polvorín",
  SUPERVISOR: "Supervisor de operaciones",
  ADMINISTRADOR: "Administrador del sistema",
};

export const DESCRIPCION_ROL: Record<RolUsuario, string> = {
  JEFE_TURNO: "Solicita vales y consulta inventario.",
  POLVORIN: "Despacha vales, registra ingresos, devoluciones y conteos.",
  SUPERVISOR: "Analiza indicadores, emite reportes y autoriza ajustes.",
  ADMINISTRADOR: "Gestiona cuentas y revisa la auditoría.",
};

export const permisosPorRol: Record<RolUsuario, Permiso[]> = {
  JEFE_TURNO: [
    "CREAR_VALE",
    "VER_VALES",
    "ANULAR_VALE", // solo sus propios vales pendientes (se verifica en /api/vales/estado)
    "VER_INVENTARIO",
    "SINCRONIZAR",
  ],

  POLVORIN: [
    "VER_VALES",
    "DESPACHAR_VALE",
    "VER_INVENTARIO",
    "REABASTECER",
    "REGISTRAR_DEVOLUCION",
    "REGISTRAR_CONCILIACION",
    "SINCRONIZAR",
  ],

  SUPERVISOR: [
    "VER_DASHBOARD",
    "VER_VALES",
    "ANULAR_VALE",
    "VER_INVENTARIO",
    "REGISTRAR_CONCILIACION",
    "GENERAR_AJUSTE",
    "SINCRONIZAR",
    "VER_REPORTES",
    "EXPORTAR_REPORTES",
    "VER_AUDITORIA",
  ],

  ADMINISTRADOR: [
    "VER_AUDITORIA",
    "ADMINISTRAR_USUARIOS",
  ],
};

export function obtenerPermisos(rol: RolUsuario): Permiso[] {
  return permisosPorRol[rol] ?? [];
}

export function esRolValido(rol: unknown): rol is RolUsuario {
  return typeof rol === "string" && (ROLES as string[]).includes(rol);
}

/* Primera pantalla a la que se envía a cada rol después de ingresar. */
export function inicioPorRol(rol: RolUsuario): string {
  switch (rol) {
    case "SUPERVISOR":
      return "/";
    case "JEFE_TURNO":
      return "/vales";
    case "POLVORIN":
      return "/vales/lista";
    case "ADMINISTRADOR":
      return "/administracion/usuarios";
  }
}
