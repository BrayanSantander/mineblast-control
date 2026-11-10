-- =====================================================================
-- MineBlast Control · V04 Cálculo independiente de indicadores (referencia SQL)
--
-- Parámetros del ensayo: fijar el MISMO año y mes que se usarán en la API,
-- el dashboard y el reporte PDF. Por defecto: octubre de 2026.
-- Este cálculo se hace desde los HECHOS, sin usar las vistas analytics, para
-- contrastar las vistas y las rutas API con una fuente independiente.
-- Tolerancia de aceptación: |diferencia| <= 0,01 en la unidad publicada.
-- =====================================================================

-- V04.1 Indicadores físicos del mes (agregación por hecho, sin unir hechos entre sí)
WITH
p AS (SELECT 2026 AS anio, 10 AS mes),
avance AS (
  SELECT SUM(fd.avance_topografico) AS metros, SUM(fd.cantidad_disparos) AS disparos
  FROM mineblast.dw.fact_disparo fd
  JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fd.fecha_key
  CROSS JOIN p WHERE df.anio = p.anio AND df.numero_mes = p.mes
),
produccion AS (
  SELECT SUM(fp.toneladas) AS toneladas, SUM(fp.viajes) AS viajes
  FROM mineblast.dw.fact_produccion fp
  JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fp.fecha_key
  CROSS JOIN p WHERE df.anio = p.anio AND df.numero_mes = p.mes
),
consumo AS (
  SELECT SUM(fc.cantidad) AS consumo_total, COUNT(*) AS lineas
  FROM mineblast.dw.fact_consumo_explosivos fc
  JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fc.fecha_key
  CROSS JOIN p WHERE df.anio = p.anio AND df.numero_mes = p.mes
)
SELECT a.metros, a.disparos, pr.toneladas, pr.viajes, c.consumo_total, c.lineas
FROM avance a CROSS JOIN produccion pr CROSS JOIN consumo c;

-- V04.2 Consumo del mes separado por naturaleza del dato
-- Si aparecen dos filas (SINTETICO y OPERACIONAL), el dashboard y el PDF
-- las están sumando juntas: registrar como hallazgo (RF15).
SELECT fc.tipo_dato, COUNT(*) AS lineas, SUM(fc.cantidad) AS cantidad
FROM mineblast.dw.fact_consumo_explosivos fc
JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fc.fecha_key
WHERE df.anio = 2026 AND df.numero_mes = 10
GROUP BY fc.tipo_dato;

-- V04.3 Lo que publica la vista mensual para el mismo período
SELECT *
FROM mineblast.analytics.vw_dashboard_kpi_mensual
WHERE anio = 2026 AND numero_mes = 10;

-- V04.4 Costo y razones recalculados con la regla "sumar componentes y luego dividir"
WITH
costo AS (
  SELECT SUM(vc.costo_total) AS costo_total
  FROM mineblast.analytics.vw_consumo_costeado vc
  JOIN mineblast.dw.dim_fecha df ON df.fecha_key = vc.fecha_key
  WHERE df.anio = 2026 AND df.numero_mes = 10
),
equivalente AS (
  SELECT SUM(ve.consumo_equivalente) AS equivalente_total
  FROM mineblast.analytics.vw_consumo_equivalente ve
  JOIN mineblast.dw.dim_fecha df ON df.fecha_key = ve.fecha_key
  WHERE df.anio = 2026 AND df.numero_mes = 10
),
metros AS (
  SELECT SUM(fd.avance_topografico) AS metros
  FROM mineblast.dw.fact_disparo fd
  JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fd.fecha_key
  WHERE df.anio = 2026 AND df.numero_mes = 10
),
toneladas AS (
  SELECT SUM(fp.toneladas) AS toneladas
  FROM mineblast.dw.fact_produccion fp
  JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fp.fecha_key
  WHERE df.anio = 2026 AND df.numero_mes = 10
)
SELECT
  c.costo_total,
  CASE WHEN m.metros    > 0 THEN c.costo_total / m.metros    END AS costo_por_metro,
  CASE WHEN t.toneladas > 0 THEN c.costo_total / t.toneladas END AS costo_por_tonelada,
  e.equivalente_total,
  CASE WHEN m.metros    > 0 THEN e.equivalente_total / m.metros    END AS equivalente_por_metro,
  CASE WHEN t.toneladas > 0 THEN e.equivalente_total / t.toneladas END AS equivalente_por_tonelada
FROM costo c CROSS JOIN equivalente e CROSS JOIN metros m CROSS JOIN toneladas t;

-- V04.5 Comprobación de la vista de costo contra el hecho (sin precio no hay costo)
-- Esperado: filas_hecho = filas_vista y 0 filas con costo nulo. Si difiere,
-- hay líneas consumidas sin precio que el costo total omite silenciosamente.
SELECT
  (SELECT COUNT(*) FROM mineblast.dw.fact_consumo_explosivos fc JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fc.fecha_key WHERE df.anio = 2026 AND df.numero_mes = 10) AS filas_hecho,
  (SELECT COUNT(*) FROM mineblast.analytics.vw_consumo_costeado vc JOIN mineblast.dw.dim_fecha df ON df.fecha_key = vc.fecha_key WHERE df.anio = 2026 AND df.numero_mes = 10) AS filas_vista,
  (SELECT COUNT(*) FROM mineblast.analytics.vw_consumo_costeado vc JOIN mineblast.dw.dim_fecha df ON df.fecha_key = vc.fecha_key WHERE df.anio = 2026 AND df.numero_mes = 10 AND vc.costo_total IS NULL) AS filas_sin_costo;

-- V04.6 Indicadores de conciliación del mes
SELECT
  COUNT(*)                                             AS conciliaciones,
  SUM(CASE WHEN f.diferencia = 0 THEN 1 ELSE 0 END)    AS sin_diferencia,
  SUM(CASE WHEN f.diferencia < 0 THEN 1 ELSE 0 END)    AS faltantes,
  SUM(CASE WHEN f.diferencia > 0 THEN 1 ELSE 0 END)    AS sobrantes,
  SUM(ABS(f.diferencia))                               AS diferencia_absoluta,
  CASE WHEN COUNT(*) > 0
       THEN 100.0 * SUM(CASE WHEN f.diferencia = 0 THEN 1 ELSE 0 END) / COUNT(*) END AS pct_conciliacion_correcta
FROM mineblast.dw.fact_conciliaciones_inventario f
JOIN mineblast.dw.dim_fecha df ON df.fecha_key = f.fecha_key
WHERE df.anio = 2026 AND df.numero_mes = 10;
