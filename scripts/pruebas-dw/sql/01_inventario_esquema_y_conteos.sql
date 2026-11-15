-- =====================================================================
-- MineBlast Control · V01 Inventario del esquema y conteos por capa
-- Ejecutar en Databricks SQL (catálogo mineblast). Solo lectura.
-- Guardar la salida completa (CSV o captura) con fecha, hora y usuario.
-- =====================================================================

-- V01.1 Objetos existentes por esquema (operacional, dw, dw_v2, analytics)
SELECT table_schema, table_name, table_type
FROM mineblast.information_schema.tables
WHERE table_schema IN ('operacional', 'dw', 'dw_v2', 'analytics')
ORDER BY table_schema, table_name;

-- V01.2 Columnas y tipos de las tablas del DW (respaldo del DDL efectivo)
SELECT table_name, ordinal_position, column_name, data_type, is_nullable
FROM mineblast.information_schema.columns
WHERE table_schema = 'dw'
ORDER BY table_name, ordinal_position;

-- V01.3 Definición SQL de las vistas analíticas (debe versionarse en el repositorio)
SELECT table_name, view_definition
FROM mineblast.information_schema.views
WHERE table_schema = 'analytics'
ORDER BY table_name;

-- V01.4 Conteo de filas por tabla y por naturaleza del dato
SELECT 'fact_consumo_explosivos' AS tabla, tipo_dato, COUNT(*) AS filas
FROM mineblast.dw.fact_consumo_explosivos GROUP BY tipo_dato
UNION ALL
SELECT 'fact_conciliaciones_inventario', tipo_dato, COUNT(*)
FROM mineblast.dw.fact_conciliaciones_inventario GROUP BY tipo_dato
UNION ALL
SELECT 'fact_disparo', 'sin columna tipo_dato', COUNT(*) FROM mineblast.dw.fact_disparo
UNION ALL
SELECT 'fact_produccion', 'sin columna tipo_dato', COUNT(*) FROM mineblast.dw.fact_produccion
UNION ALL
SELECT 'dim_fecha', '-', COUNT(*) FROM mineblast.dw.dim_fecha
UNION ALL
SELECT 'dim_explosivo', '-', COUNT(*) FROM mineblast.dw.dim_explosivo
UNION ALL
SELECT 'dim_labor', '-', COUNT(*) FROM mineblast.dw.dim_labor
UNION ALL
SELECT 'dim_turno', '-', COUNT(*) FROM mineblast.dw.dim_turno
UNION ALL
SELECT 'dim_sector', '-', COUNT(*) FROM mineblast.dw.dim_sector
ORDER BY tabla, tipo_dato;
-- Nota: si fact_disparo o fact_produccion SÍ tienen tipo_dato, reemplazar la
-- constante por la columna. Si no la tienen, registrar el hallazgo: la
-- naturaleza del dato (sintético/operacional) no queda identificada en esos hechos.

-- V01.5 Completitud del tránsito operacional -> DW (líneas de vale)
-- Esperado: 0 líneas operacionales sin fila en fact_consumo_explosivos.
SELECT COUNT(*) AS lineas_sin_hecho
FROM mineblast.operacional.vale_detalle d
LEFT ANTI JOIN mineblast.dw.fact_consumo_explosivos f
  ON f.vale_id = d.registro_uuid
WHERE d.cantidad > 0;

-- V01.6 Completitud del tránsito operacional -> DW (conciliaciones)
SELECT COUNT(*) AS conciliaciones_sin_hecho
FROM mineblast.operacional.conciliaciones c
LEFT ANTI JOIN mineblast.dw.fact_conciliaciones_inventario f
  ON f.registro_uuid = c.registro_uuid;
