-- =====================================================================
-- MineBlast Control · V03 Idempotencia del proceso ETL (operacional -> DW)
--
-- Procedimiento (registrar cada paso con fecha/hora):
--   1. Ejecutar V03.1 y guardar el resultado como "antes".
--   2. Ejecutar el pipeline sin cambios en el origen:
--        POST http://localhost:3000/api/pipeline        (repetir 3 veces)
--   3. Ejecutar V03.1 después de cada repetición.
-- Criterio de aceptación (RNF04 / K05): filas, claves distintas y sumas de
-- control idénticas en las 4 tomas. Cualquier diferencia es NO CONFORME.
-- =====================================================================

-- V03.1 Totales de control
SELECT
  current_timestamp()                                   AS toma,
  'fact_consumo_explosivos'                              AS tabla,
  COUNT(*)                                               AS filas,
  COUNT(DISTINCT vale_id)                                AS claves_origen,
  ROUND(SUM(cantidad), 4)                                AS suma_control,
  MAX(consumo_key)                                       AS max_clave
FROM mineblast.dw.fact_consumo_explosivos
WHERE tipo_dato = 'OPERACIONAL_MINEBLAST'
UNION ALL
SELECT
  current_timestamp(),
  'fact_conciliaciones_inventario',
  COUNT(*),
  COUNT(DISTINCT registro_uuid),
  ROUND(SUM(diferencia), 4),
  MAX(conciliacion_key)
FROM mineblast.dw.fact_conciliaciones_inventario
WHERE tipo_dato = 'OPERACIONAL_MINEBLAST'
UNION ALL
SELECT current_timestamp(), 'dim_explosivo', COUNT(*), COUNT(DISTINCT explosivo), NULL, MAX(explosivo_key) FROM mineblast.dw.dim_explosivo
UNION ALL
SELECT current_timestamp(), 'dim_labor',     COUNT(*), COUNT(DISTINCT labor),     NULL, MAX(labor_key)     FROM mineblast.dw.dim_labor;

-- V03.2 Idempotencia de la capa operacional central (sincronización)
-- Esperado: 0. Un registro_uuid repetido indica que un reintento creó un duplicado.
SELECT 'vales' AS tabla, COUNT(*) AS uuid_repetidos FROM (SELECT registro_uuid FROM mineblast.operacional.vales GROUP BY registro_uuid HAVING COUNT(*) > 1)
UNION ALL SELECT 'vale_detalle', COUNT(*) FROM (SELECT registro_uuid FROM mineblast.operacional.vale_detalle GROUP BY registro_uuid HAVING COUNT(*) > 1)
UNION ALL SELECT 'movimientos_inventario', COUNT(*) FROM (SELECT registro_uuid FROM mineblast.operacional.movimientos_inventario GROUP BY registro_uuid HAVING COUNT(*) > 1)
UNION ALL SELECT 'conciliaciones', COUNT(*) FROM (SELECT registro_uuid FROM mineblast.operacional.conciliaciones GROUP BY registro_uuid HAVING COUNT(*) > 1);

-- V03.3 Historia de versiones de las tablas Delta (evidencia de qué ejecución modificó qué)
DESCRIBE HISTORY mineblast.dw.fact_consumo_explosivos LIMIT 10;
DESCRIBE HISTORY mineblast.dw.fact_conciliaciones_inventario LIMIT 10;
