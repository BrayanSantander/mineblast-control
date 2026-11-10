/*
 * Estilo común de los gráficos (Recharts) sobre el tema oscuro.
 *
 * Serie 1: naranja de la marca, con contraste ≥ 3:1 sobre la superficie
 * oscura. Serie 2: gris azulado, distinguible de la serie 1 también para
 * personas con daltonismo. La serie 2 solo aparece junto a la 1 y
 * siempre con leyenda.
 */

export const COLOR_GRAFICO = {
  serie1: "#f47a1f",
  serie1Suave: "rgba(244, 122, 31, 0.28)",
  serie2: "#8fa1b5",
  grilla: "#232a33",
  eje: "#7b8592",
  etiqueta: "#c5ccd5",
  superficie: "#161b22",
};

export const ejeTick = {
  fill: COLOR_GRAFICO.eje,
  fontSize: 11,
};

export const categoriaTick = {
  fill: COLOR_GRAFICO.etiqueta,
  fontSize: 11,
};

export const tooltipContenido = {
  backgroundColor: "#1c222b",
  border: "1px solid #343c47",
  borderRadius: "8px",
  boxShadow: "0 12px 28px rgba(0, 0, 0, 0.45)",
  padding: "8px 12px",
  fontSize: "12px",
};

export const tooltipEtiqueta = {
  color: "#f1f3f5",
  fontWeight: 600,
  marginBottom: "2px",
};

export const tooltipItem = {
  color: "#c5ccd5",
  padding: 0,
};

export const tooltipCursor = {
  fill: "rgba(244, 122, 31, 0.08)",
  stroke: "#343c47",
};
