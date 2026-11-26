/*
 * Origen de los datos analíticos (panel y reporte PDF).
 *
 * En el DW v1, fact_consumo_explosivos.tipo_dato distingue:
 *   OPERACIONAL_MINEBLAST  → registrado en la aplicación y cargado al sincronizar;
 *   cualquier otro valor   → dataset sintético de validación 2022–2026 (o sin clasificar).
 * Avance (fact_disparo) y producción (fact_produccion) no tienen columna de
 * origen en el DW v1: provienen de planillas y se informan así.
 *
 * Este módulo no accede a la base: lo usan el servidor y las pantallas.
 */
export const TIPO_OPERACIONAL = "OPERACIONAL_MINEBLAST";

export type OrigenDatos = {
  clasificacion: "OPERACIONAL" | "SINTETICO" | "MIXTO" | "SIN_DATOS";
  lineas_operacionales: number;
  lineas_sinteticas: number;
  detalle: { tipo_dato: string; lineas: number; cantidad: number }[];
  avance_produccion: string;
  fuente: string;
  consultado_en: string;
};

export function resumirOrigen(filas: unknown, ahora = new Date()): OrigenDatos {
  const detalle = (Array.isArray(filas) ? filas : []).map((f) => {
    const r = f as Record<string, unknown>;
    return { tipo_dato: String(r.tipo_dato ?? "SIN_CLASIFICAR"), lineas: Number(r.lineas ?? 0) || 0, cantidad: Number(r.cantidad ?? 0) || 0 };
  });
  const operacionales = detalle.filter((d) => d.tipo_dato === TIPO_OPERACIONAL).reduce((a, d) => a + d.lineas, 0);
  const sinteticas = detalle.filter((d) => d.tipo_dato !== TIPO_OPERACIONAL).reduce((a, d) => a + d.lineas, 0);
  const clasificacion =
    operacionales + sinteticas === 0 ? "SIN_DATOS" : sinteticas === 0 ? "OPERACIONAL" : operacionales === 0 ? "SINTETICO" : "MIXTO";
  return {
    clasificacion,
    lineas_operacionales: operacionales,
    lineas_sinteticas: sinteticas,
    detalle,
    avance_produccion: "Planillas de Planificación (el DW v1 no registra su origen; el dataset 2022–2026 es sintético)",
    fuente: "Databricks · mineblast.dw y mineblast.analytics",
    consultado_en: ahora.toISOString(),
  };
}

/* Texto para el panel y el PDF. Nunca presenta un dato sintético como operacional. */
export function textoOrigen(o: Pick<OrigenDatos, "clasificacion" | "lineas_operacionales" | "lineas_sinteticas">): string {
  switch (o.clasificacion) {
    case "OPERACIONAL":
      return `Datos operacionales registrados en MineBlast (${o.lineas_operacionales} líneas de consumo).`;
    case "SINTETICO":
      return `Datos sintéticos de validación o demostración (${o.lineas_sinteticas} líneas). No corresponden a la operación real.`;
    case "MIXTO":
      return `Mezcla de datos: ${o.lineas_sinteticas} líneas sintéticas (validación o demostración) y ${o.lineas_operacionales} operacionales. Las cifras suman ambos orígenes.`;
    default:
      return "Sin datos de consumo para el período y los filtros seleccionados.";
  }
}
