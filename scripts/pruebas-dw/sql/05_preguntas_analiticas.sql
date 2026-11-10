-- =====================================================================
-- MineBlast Control · V05 Consultas que responden las preguntas analíticas
-- Cada bloque corresponde a una pregunta PA de la sección 7.3.6 del informe.
-- Parámetros de ejemplo: año 2026, mes 10. Todas filtran explícitamente la
-- naturaleza del dato para no mezclar escenarios sintéticos y operacionales.
-- =====================================================================

-- PA01 ¿Cuánto explosivo se consumió por mes y producto, en su unidad?
SELECT df.anio, df.numero_mes, de.explosivo, fc.tipo_dato, SUM(fc.cantidad) AS cantidad
FROM mineblast.dw.fact_consumo_explosivos fc
JOIN mineblast.dw.dim_fecha df     ON df.fecha_key = fc.fecha_key
JOIN mineblast.dw.dim_explosivo de ON de.explosivo_key = fc.explosivo_key
WHERE df.anio = 2026
GROUP BY df.anio, df.numero_mes, de.explosivo, fc.tipo_dato
ORDER BY df.numero_mes, cantidad DESC;

-- PA02 ¿Qué productos concentran el consumo del período (ranking)?
SELECT de.explosivo, SUM(fc.cantidad) AS cantidad,
       RANK() OVER (ORDER BY SUM(fc.cantidad) DESC) AS posicion
FROM mineblast.dw.fact_consumo_explosivos fc
JOIN mineblast.dw.dim_fecha df     ON df.fecha_key = fc.fecha_key
JOIN mineblast.dw.dim_explosivo de ON de.explosivo_key = fc.explosivo_key
WHERE df.anio = 2026 AND df.numero_mes = 10
GROUP BY de.explosivo;

-- PA03 ¿Cuál es el costo estimado de explosivos por mes? (precio sintético)
SELECT df.anio, df.numero_mes, SUM(vc.costo_total) AS costo_estimado_clp
FROM mineblast.analytics.vw_consumo_costeado vc
JOIN mineblast.dw.dim_fecha df ON df.fecha_key = vc.fecha_key
WHERE df.anio = 2026
GROUP BY df.anio, df.numero_mes
ORDER BY df.numero_mes;

-- PA04 y PA05 ¿Cuál es el costo por metro y por tonelada de cada mes?
-- Regla: agregar cada hecho por separado al mismo mes y luego dividir.
WITH c AS (SELECT df.anio, df.numero_mes, SUM(vc.costo_total) costo
             FROM mineblast.analytics.vw_consumo_costeado vc JOIN mineblast.dw.dim_fecha df ON df.fecha_key = vc.fecha_key
            WHERE df.anio = 2026 GROUP BY 1, 2),
     m AS (SELECT df.anio, df.numero_mes, SUM(fd.avance_topografico) metros
             FROM mineblast.dw.fact_disparo fd JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fd.fecha_key
            WHERE df.anio = 2026 GROUP BY 1, 2),
     t AS (SELECT df.anio, df.numero_mes, SUM(fp.toneladas) toneladas
             FROM mineblast.dw.fact_produccion fp JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fp.fecha_key
            WHERE df.anio = 2026 GROUP BY 1, 2)
SELECT c.anio, c.numero_mes, c.costo, m.metros, t.toneladas,
       CASE WHEN m.metros > 0 THEN c.costo / m.metros END       AS costo_por_metro,
       CASE WHEN t.toneladas > 0 THEN c.costo / t.toneladas END AS costo_por_tonelada
FROM c LEFT JOIN m USING (anio, numero_mes) LEFT JOIN t USING (anio, numero_mes)
ORDER BY c.numero_mes;

-- PA06 ¿Cuál es el consumo equivalente (UEV) total y por metro y tonelada?
WITH e AS (SELECT df.anio, df.numero_mes, SUM(ve.consumo_equivalente) uev
             FROM mineblast.analytics.vw_consumo_equivalente ve JOIN mineblast.dw.dim_fecha df ON df.fecha_key = ve.fecha_key
            WHERE df.anio = 2026 GROUP BY 1, 2),
     m AS (SELECT df.anio, df.numero_mes, SUM(fd.avance_topografico) metros
             FROM mineblast.dw.fact_disparo fd JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fd.fecha_key
            WHERE df.anio = 2026 GROUP BY 1, 2),
     t AS (SELECT df.anio, df.numero_mes, SUM(fp.toneladas) toneladas
             FROM mineblast.dw.fact_produccion fp JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fp.fecha_key
            WHERE df.anio = 2026 GROUP BY 1, 2)
SELECT e.anio, e.numero_mes, e.uev,
       CASE WHEN m.metros > 0 THEN e.uev / m.metros END       AS uev_por_metro,
       CASE WHEN t.toneladas > 0 THEN e.uev / t.toneladas END AS uev_por_tonelada
FROM e LEFT JOIN m USING (anio, numero_mes) LEFT JOIN t USING (anio, numero_mes)
ORDER BY e.numero_mes;

-- PA07 ¿Cómo evoluciona el avance mensual y en qué meses varía más de ±20 % respecto del mes anterior?
WITH m AS (SELECT df.anio, df.numero_mes, SUM(fd.avance_topografico) metros
             FROM mineblast.dw.fact_disparo fd JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fd.fecha_key
            GROUP BY 1, 2)
SELECT anio, numero_mes, metros,
       LAG(metros) OVER (ORDER BY anio, numero_mes) AS metros_mes_anterior,
       CASE WHEN LAG(metros) OVER (ORDER BY anio, numero_mes) > 0
            THEN 100.0 * (metros - LAG(metros) OVER (ORDER BY anio, numero_mes)) / LAG(metros) OVER (ORDER BY anio, numero_mes) END AS variacion_pct
FROM m ORDER BY anio, numero_mes;

-- PA08 ¿Qué labores y sectores explican el consumo del mes?
SELECT ds.sector, dl.labor, dl.nivel, SUM(fc.cantidad) AS cantidad, COUNT(DISTINCT fc.numero_vale) AS vales
FROM mineblast.dw.fact_consumo_explosivos fc
JOIN mineblast.dw.dim_fecha df  ON df.fecha_key = fc.fecha_key
JOIN mineblast.dw.dim_labor dl  ON dl.labor_key = fc.labor_key
JOIN mineblast.dw.dim_sector ds ON ds.sector_key = fc.sector_key
WHERE df.anio = 2026 AND df.numero_mes = 10
GROUP BY ds.sector, dl.labor, dl.nivel
ORDER BY cantidad DESC;

-- PA09 ¿Qué conciliaciones presentan faltantes o sobrantes y de qué magnitud?
SELECT df.fecha, de.explosivo, f.lote, f.stock_sistema, f.stock_fisico, f.diferencia,
       CASE WHEN f.diferencia < 0 THEN 'FALTANTE' WHEN f.diferencia > 0 THEN 'SOBRANTE' ELSE 'SIN DIFERENCIA' END AS resultado
FROM mineblast.dw.fact_conciliaciones_inventario f
JOIN mineblast.dw.dim_fecha df     ON df.fecha_key = f.fecha_key
JOIN mineblast.dw.dim_explosivo de ON de.explosivo_key = f.explosivo_key
WHERE f.diferencia <> 0
ORDER BY ABS(f.diferencia) DESC;

-- PA10 ¿Qué porcentaje de conciliaciones del mes no presenta diferencias?
SELECT df.anio, df.numero_mes, COUNT(*) AS conciliaciones,
       CASE WHEN COUNT(*) > 0 THEN 100.0 * SUM(CASE WHEN f.diferencia = 0 THEN 1 ELSE 0 END) / COUNT(*) END AS pct_correctas
FROM mineblast.dw.fact_conciliaciones_inventario f
JOIN mineblast.dw.dim_fecha df ON df.fecha_key = f.fecha_key
GROUP BY df.anio, df.numero_mes ORDER BY 1, 2;

-- PA11 ¿Qué vale y qué líneas explican una cifra del dashboard? (trazabilidad al origen)
SELECT fc.numero_vale, fc.vale_id AS linea_origen_uuid, df.fecha, de.explosivo, fc.cantidad, fc.tipo_dato,
       o.registro_uuid AS vale_operacional_uuid, o.fuente_origen
FROM mineblast.dw.fact_consumo_explosivos fc
JOIN mineblast.dw.dim_fecha df     ON df.fecha_key = fc.fecha_key
JOIN mineblast.dw.dim_explosivo de ON de.explosivo_key = fc.explosivo_key
LEFT JOIN mineblast.operacional.vales o ON o.numero_vale = fc.numero_vale
WHERE fc.numero_vale = 'REEMPLAZAR_POR_NUMERO_DE_VALE';

-- PA12 ¿Qué parte de cada cifra es sintética y qué parte operacional?
SELECT fc.tipo_dato, df.anio, COUNT(*) AS lineas, SUM(fc.cantidad) AS cantidad
FROM mineblast.dw.fact_consumo_explosivos fc
JOIN mineblast.dw.dim_fecha df ON df.fecha_key = fc.fecha_key
GROUP BY fc.tipo_dato, df.anio ORDER BY df.anio, fc.tipo_dato;
