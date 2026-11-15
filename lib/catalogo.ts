/*
 * Catálogos iniciales del modelo operacional v2.
 *
 * Módulo sin dependencias: lo usan el esquema (para sembrar las tablas
 * explosivo, familia_explosivo, unidad_medida, turno y tipo_movimiento)
 * y las pantallas (listas de selección y unidad de cada producto).
 * La clasificación por familia y la unidad de cada producto es el catálogo
 * inicial; el encargado del polvorín debe validarlo antes de producción.
 */

export type CodigoUnidad = "KG" | "UN" | "M";

export const UNIDADES: { codigo: CodigoUnidad; nombre: string }[] = [
  { codigo: "KG", nombre: "Kilogramo" },
  { codigo: "UN", nombre: "Unidad" },
  { codigo: "M", nombre: "Metro" },
];

export const FAMILIAS = [
  "Agente de tronadura (ANFO)",
  "Emulsión",
  "Explosivo encartuchado",
  "Booster",
  "Cordón detonante",
  "Iniciador",
  "Accesorio de tronadura",
] as const;

export type ProductoCatalogo = { nombre: string; familia: (typeof FAMILIAS)[number]; unidad: CodigoUnidad };

export const PRODUCTOS: ProductoCatalogo[] = [
  { nombre: "AMEX", familia: "Agente de tronadura (ANFO)", unidad: "KG" },
  { nombre: "AMEX UH", familia: "Agente de tronadura (ANFO)", unidad: "KG" },
  { nombre: "AMEX LD", familia: "Agente de tronadura (ANFO)", unidad: "KG" },
  { nombre: "AMEXAL 400", familia: "Agente de tronadura (ANFO)", unidad: "KG" },
  { nombre: "EMULNOR 3000", familia: "Emulsión", unidad: "KG" },
  { nombre: "EMULSION GRANEL", familia: "Emulsión", unidad: "KG" },
  { nombre: "SENATEL ULTREX", familia: "Emulsión", unidad: "KG" },
  { nombre: "SOFTRON", familia: "Explosivo encartuchado", unidad: "KG" },
  { nombre: "TRIMEX", familia: "Explosivo encartuchado", unidad: "KG" },
  { nombre: "EXACORTE", familia: "Explosivo encartuchado", unidad: "KG" },
  { nombre: "PENTEX CILINDRICO 150", familia: "Booster", unidad: "UN" },
  { nombre: "PENTEX CILINDRICO 225", familia: "Booster", unidad: "UN" },
  { nombre: "PENTEX CILINDRICO 450", familia: "Booster", unidad: "UN" },
  { nombre: "MINIBOOSTER 40G", familia: "Booster", unidad: "UN" },
  { nombre: "RIOCORD 3P", familia: "Cordón detonante", unidad: "M" },
  { nombre: "GUIA COMPUESTA", familia: "Iniciador", unidad: "UN" },
  { nombre: "I-KON", familia: "Iniciador", unidad: "UN" },
  { nombre: "CABLE DE DISPARO", familia: "Accesorio de tronadura", unidad: "M" },
  { nombre: "CABLE DE CONEXION", familia: "Accesorio de tronadura", unidad: "M" },
  { nombre: "DET NO ELECTRICO", familia: "Iniciador", unidad: "UN" },
];

/* Nombres para las listas de selección (mismo orden que antes). */
export const EXPLOSIVOS: string[] = PRODUCTOS.map((p) => p.nombre);

/* Unidad del catálogo para un producto, o undefined si no está en el catálogo inicial. */
export function unidadDe(nombre: string): CodigoUnidad | undefined {
  const n = nombre.trim().toUpperCase();
  return PRODUCTOS.find((p) => p.nombre === n)?.unidad;
}

export const TURNOS = [
  { codigo: "DIA", nombre: "Día", hora_inicio: "08:00", hora_fin: "20:00" },
  { codigo: "NOCHE", nombre: "Noche", hora_inicio: "20:00", hora_fin: "08:00" },
];

/*
 * Tipos de movimiento con identificador fijo: las restricciones CHECK de
 * movimiento_inventario se escriben con estos números.
 */
export const TIPOS_MOVIMIENTO = [
  { id: 1, codigo: "REABASTECIMIENTO", signo: 1 },
  { id: 2, codigo: "DESPACHO", signo: -1 },
  { id: 3, codigo: "DEVOLUCION", signo: 1 },
  { id: 4, codigo: "AJUSTE_ENTRADA", signo: 1 },
  { id: 5, codigo: "AJUSTE_SALIDA", signo: -1 },
] as const;

export type CodigoMovimiento = (typeof TIPOS_MOVIMIENTO)[number]["codigo"];

export function idTipoMovimiento(codigo: CodigoMovimiento): number {
  return TIPOS_MOVIMIENTO.find((t) => t.codigo === codigo)!.id;
}

/* Lote genérico para registros antiguos que no tenían lote. */
export const LOTE_SIN_CODIGO = "S/L";
/* Sector genérico para labores ingresadas sin sector. */
export const SECTOR_SIN_NOMBRE = "SIN SECTOR";
