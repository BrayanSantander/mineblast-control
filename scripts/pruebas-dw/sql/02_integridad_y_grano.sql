-- =====================================================================
-- MineBlast Control · V02 Integridad referencial y grano del modelo dimensional
-- Resultado esperado en TODAS las consultas: 0 filas o contador = 0.
-- Un valor distinto de cero es un hallazgo que debe registrarse, no ocultarse.
-- =====================================================================

-- V02.1 Unicidad de claves sustitutas en dimensiones
SELECT 'dim_fecha' AS dimension, COUNT(*) - COUNT(DISTINCT fecha_key) AS claves_repetidas FROM mineblast.dw.dim_fecha
UNION ALL SELECT 'dim_explosivo', COUNT(*) - COUNT(DISTINCT explosivo_key) FROM mineblast.dw.dim_explosivo
UNION ALL SELECT 'dim_labor',     COUNT(*) - COUNT(DISTINCT labor_key)     FROM mineblast.dw.dim_labor
UNION ALL SELECT 'dim_turno',     COUNT(*) - COUNT(DISTINCT turno_key)     FROM mineblast.dw.dim_turno
UNION ALL SELECT 'dim_sector',    COUNT(*) - COUNT(DISTINCT sector_key)    FROM mineblast.dw.dim_sector;

-- V02.2 Unicidad de clave natural en dimensiones (un miembro por código)
SELECT 'dim_fecha' AS dimension, COUNT(*) AS naturales_repetidas FROM (SELECT fecha FROM mineblast.dw.dim_fecha GROUP BY fecha HAVING COUNT(*) > 1)
UNION ALL SELECT 'dim_explosivo', COUNT(*) FROM (SELECT UPPER(TRIM(explosivo)) k FROM mineblast.dw.dim_explosivo GROUP BY k HAVING COUNT(*) > 1)
UNION ALL SELECT 'dim_turno',     COUNT(*) FROM (SELECT UPPER(TRIM(turno)) k FROM mineblast.dw.dim_turno GROUP BY k HAVING COUNT(*) > 1)
UNION ALL SELECT 'dim_sector',    COUNT(*) FROM (SELECT UPPER(TRIM(sector)) k FROM mineblast.dw.dim_sector GROUP BY k HAVING COUNT(*) > 1)
UNION ALL SELECT 'dim_labor',     COUNT(*) FROM (SELECT UPPER(TRIM(labor)) l, UPPER(TRIM(COALESCE(nivel,''))) n, UPPER(TRIM(COALESCE(sector,''))) s FROM mineblast.dw.dim_labor GROUP BY l, n, s HAVING COUNT(*) > 1);

-- V02.3 Claves foráneas nulas o sin miembro en la dimensión (consumo)
-- La carga usa LEFT JOIN: si una labor/turno/sector/explosivo no existe en la
-- dimensión, la clave queda NULL y la fila desaparece de los filtros del dashboard.
SELECT
  SUM(CASE WHEN f.fecha_key     IS NULL OR df.fecha_key     IS NULL THEN 1 ELSE 0 END) AS sin_fecha,
  SUM(CASE WHEN f.explosivo_key IS NULL OR de.explosivo_key IS NULL THEN 1 ELSE 0 END) AS sin_explosivo,
  SUM(CASE WHEN f.labor_key     IS NULL OR dl.labor_key     IS NULL THEN 1 ELSE 0 END) AS sin_labor,
  SUM(CASE WHEN f.turno_key     IS NULL OR dt.turno_key     IS NULL THEN 1 ELSE 0 END) AS sin_turno,
  SUM(CASE WHEN f.sector_key    IS NULL OR ds.sector_key    IS NULL THEN 1 ELSE 0 END) AS sin_sector,
  COUNT(*) AS filas_evaluadas
FROM mineblast.dw.fact_consumo_explosivos f
LEFT JOIN mineblast.dw.dim_fecha     df ON df.fecha_key     = f.fecha_key
LEFT JOIN mineblast.dw.dim_explosivo de ON de.explosivo_key = f.explosivo_key
LEFT JOIN mineblast.dw.dim_labor     dl ON dl.labor_key     = f.labor_key
LEFT JOIN mineblast.dw.dim_turno     dt ON dt.turno_key     = f.turno_key
LEFT JOIN mineblast.dw.dim_sector    ds ON ds.sector_key    = f.sector_key;

-- V02.4 Claves foráneas nulas o huérfanas (disparo y producción)
SELECT 'fact_disparo' AS hecho,
  SUM(CASE WHEN df.fecha_key  IS NULL THEN 1 ELSE 0 END) AS sin_fecha,
  SUM(CASE WHEN dl.labor_key  IS NULL THEN 1 ELSE 0 END) AS sin_labor,
  SUM(CASE WHEN dt.turno_key  IS NULL THEN 1 ELSE 0 END) AS sin_turno,
  SUM(CASE WHEN ds.sector_key IS NULL THEN 1 ELSE 0 END) AS sin_sector,
  COUNT(*) AS filas_evaluadas
FROM mineblast.dw.fact_disparo f
LEFT JOIN mineblast.dw.dim_fecha  df ON df.fecha_key  = f.fecha_key
LEFT JOIN mineblast.dw.dim_labor  dl ON dl.labor_key  = f.labor_key
LEFT JOIN mineblast.dw.dim_turno  dt ON dt.turno_key  = f.turno_key
LEFT JOIN mineblast.dw.dim_sector ds ON ds.sector_key = f.sector_key
UNION ALL
SELECT 'fact_produccion',
  SUM(CASE WHEN df.fecha_key  IS NULL THEN 1 ELSE 0 END),
  SUM(CASE WHEN dl.labor_key  IS NULL THEN 1 ELSE 0 END),
  SUM(CASE WHEN dt.turno_key  IS NULL THEN 1 ELSE 0 END),
  SUM(CASE WHEN ds.sector_key IS NULL THEN 1 ELSE 0 END),
  COUNT(*)
FROM mineblast.dw.fact_produccion f
LEFT JOIN mineblast.dw.dim_fecha  df ON df.fecha_key  = f.fecha_key
LEFT JOIN mineblast.dw.dim_labor  dl ON dl.labor_key  = f.labor_key
LEFT JOIN mineblast.dw.dim_turno  dt ON dt.turno_key  = f.turno_key
LEFT JOIN mineblast.dw.dim_sector ds ON ds.sector_key = f.sector_key;

-- V02.5 Claves foráneas de conciliación (solo Fecha y Explosivo según la matriz BUS)
SELECT
  SUM(CASE WHEN df.fecha_key     IS NULL THEN 1 ELSE 0 END) AS sin_fecha,
  SUM(CASE WHEN de.explosivo_key IS NULL THEN 1 ELSE 0 END) AS sin_explosivo,
  COUNT(*) AS filas_evaluadas
FROM mineblast.dw.fact_conciliaciones_inventario f
LEFT JOIN mineblast.dw.dim_fecha     df ON df.fecha_key     = f.fecha_key
LEFT JOIN mineblast.dw.dim_explosivo de ON de.explosivo_key = f.explosivo_key;

-- V02.6 Grano de fact_consumo_explosivos: una fila por línea de vale.
-- La línea se identifica por (vale_id, explosivo_key): en lo que carga la aplicación vale_id ya es el
-- registro_uuid de la línea; en el dataset sintético de validación vale_id es el folio del vale y cada
-- explosivo del vale es una línea distinta. Un duplicado real (misma línea dos veces) sigue apareciendo aquí.
SELECT vale_id AS linea_origen, explosivo_key, COUNT(*) AS filas
FROM mineblast.dw.fact_consumo_explosivos
WHERE vale_id IS NOT NULL
GROUP BY vale_id, explosivo_key HAVING COUNT(*) > 1;

-- V02.7 Grano de fact_disparo: una fila por disparo identificado
SELECT disparo_id, COUNT(*) AS filas
FROM mineblast.dw.fact_disparo
GROUP BY disparo_id HAVING COUNT(*) > 1;

-- V02.8 Grano de fact_produccion: una fila por registro de producción
SELECT produccion_id, COUNT(*) AS filas
FROM mineblast.dw.fact_produccion
GROUP BY produccion_id HAVING COUNT(*) > 1;

-- V02.9 Grano de fact_conciliaciones_inventario: un conteo por explosivo/lote/fecha de corte
SELECT fecha_key, explosivo_key, lote, COUNT(*) AS filas
FROM mineblast.dw.fact_conciliaciones_inventario
GROUP BY fecha_key, explosivo_key, lote HAVING COUNT(*) > 1;

-- V02.10 Regla de negocio: diferencia = stock_fisico - stock_sistema
SELECT COUNT(*) AS diferencias_mal_calculadas
FROM mineblast.dw.fact_conciliaciones_inventario
WHERE ABS(diferencia - (stock_fisico - stock_sistema)) > 0.0001;

-- V02.11 Medidas imposibles
SELECT 'consumo cantidad <= 0' AS regla, COUNT(*) AS filas FROM mineblast.dw.fact_consumo_explosivos WHERE cantidad <= 0
UNION ALL SELECT 'disparo avance < 0',  COUNT(*) FROM mineblast.dw.fact_disparo    WHERE avance_topografico < 0
UNION ALL SELECT 'produccion t < 0',    COUNT(*) FROM mineblast.dw.fact_produccion WHERE toneladas < 0
UNION ALL SELECT 'conciliacion stock_fisico < 0', COUNT(*) FROM mineblast.dw.fact_conciliaciones_inventario WHERE stock_fisico < 0;

-- V02.12 Datos personales en el DW (RNF09). Esperado: 0 valores informados.
-- fact_consumo_explosivos recibe firma_supervisor desde la carga (lib/pipeline-dw.ts).
SELECT COUNT(*) AS filas_con_firma
FROM mineblast.dw.fact_consumo_explosivos
WHERE firma_supervisor IS NOT NULL AND TRIM(firma_supervisor) <> '';
