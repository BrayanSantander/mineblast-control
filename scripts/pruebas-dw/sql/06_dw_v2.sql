-- =====================================================================
-- MineBlast Control · V06 Data Warehouse v2 (mineblast.dw_v2)
-- Solo lectura. Lo ejecuta scripts/pruebas-dw/ejecutar.mjs (IT02–IT05) y
-- también puede correrse a mano en el SQL Editor. Cada consulta debe dar 0
-- en todas sus columnas numéricas salvo las marcadas "informativo".
-- SQL estándar: probado también en PostgreSQL (scripts/pruebas-dw-v2).
-- =====================================================================

-- V06.1 Completitud operacional -> dw_v2: líneas despachadas sin hecho (por folio y línea)
SELECT COUNT(*) AS lineas_sin_hecho
FROM (
  SELECT v.numero_vale,
         COALESCE(d.nro_linea, ROW_NUMBER() OVER (PARTITION BY d.vale_uuid ORDER BY d.creado_en, d.registro_uuid)) AS nro_linea,
         COALESCE(d.cantidad_despachada, CASE WHEN v.estado = 'DESPACHADO' THEN d.cantidad END) AS despachada,
         v.fecha_vale
    FROM mineblast.operacional.vale_detalle d
    JOIN mineblast.operacional.vales v ON v.registro_uuid = d.vale_uuid
) s
WHERE s.despachada > 0
  AND s.fecha_vale BETWEEN DATE '2022-01-01' AND DATE '2027-12-31'
  AND NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.fact_consumo_explosivos f
                   WHERE f.numero_vale = s.numero_vale AND f.nro_linea = s.nro_linea);

-- V06.2 Completitud: lote y fecha conciliados sin fila en la instantánea
SELECT COUNT(*) AS conciliaciones_sin_hecho
FROM (SELECT DISTINCT c.fecha, UPPER(TRIM(c.explosivo)) AS explosivo, UPPER(TRIM(c.lote)) AS lote
        FROM mineblast.operacional.conciliaciones c
       WHERE c.fecha BETWEEN DATE '2022-01-01' AND DATE '2027-12-31') c
WHERE NOT EXISTS (
  SELECT 1 FROM mineblast.dw_v2.fact_conciliacion_inventario f
    JOIN mineblast.dw_v2.dim_lote l ON l.lote_key = f.lote_key
   WHERE l.codigo_lote = c.lote AND l.explosivo_codigo = c.explosivo
     AND f.fecha_key = CAST(EXTRACT(YEAR FROM c.fecha) * 10000 + EXTRACT(MONTH FROM c.fecha) * 100 + EXTRACT(DAY FROM c.fecha) AS INT));

-- V06.3 Grano: PK compuesta y clave natural de la línea sin repetidos
SELECT
  (SELECT COUNT(*) FROM (SELECT fecha_key, explosivo_key, lote_key, labor_key, turno_key, origen_key, numero_vale, nro_linea
                           FROM mineblast.dw_v2.fact_consumo_explosivos
                          GROUP BY fecha_key, explosivo_key, lote_key, labor_key, turno_key, origen_key, numero_vale, nro_linea
                         HAVING COUNT(*) > 1) a) AS pk_consumo_repetida,
  (SELECT COUNT(*) FROM (SELECT origen_key, numero_vale, nro_linea FROM mineblast.dw_v2.fact_consumo_explosivos
                          GROUP BY origen_key, numero_vale, nro_linea HAVING COUNT(*) > 1) b) AS linea_repetida,
  (SELECT COUNT(*) FROM (SELECT fecha_key, lote_key, origen_key FROM mineblast.dw_v2.fact_conciliacion_inventario
                          GROUP BY fecha_key, lote_key, origen_key HAVING COUNT(*) > 1) c) AS conteo_repetido,
  (SELECT COUNT(*) FROM (SELECT fecha_key, labor_key, turno_key, origen_key, disparo_id FROM mineblast.dw_v2.fact_disparo
                          GROUP BY fecha_key, labor_key, turno_key, origen_key, disparo_id HAVING COUNT(*) > 1) d) AS disparo_repetido;

-- V06.4 Integridad referencial: claves de hechos sin miembro en su dimensión
SELECT
  (SELECT COUNT(*) FROM mineblast.dw_v2.fact_consumo_explosivos f
     WHERE NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_fecha x WHERE x.fecha_key = f.fecha_key)
        OR NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_explosivo x WHERE x.explosivo_key = f.explosivo_key)
        OR NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_lote x WHERE x.lote_key = f.lote_key)
        OR NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_labor x WHERE x.labor_key = f.labor_key)
        OR NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_turno x WHERE x.turno_key = f.turno_key)
        OR NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_origen_dato x WHERE x.origen_key = f.origen_key)) AS consumo_huerfanos,
  (SELECT COUNT(*) FROM mineblast.dw_v2.fact_conciliacion_inventario f
     WHERE NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_explosivo x WHERE x.explosivo_key = f.explosivo_key)
        OR NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_lote x WHERE x.lote_key = f.lote_key)) AS conciliacion_huerfanos,
  (SELECT COUNT(*) FROM mineblast.dw_v2.fact_consumo_explosivos f
     JOIN mineblast.dw_v2.dim_lote l ON l.lote_key = f.lote_key
     JOIN mineblast.dw_v2.dim_explosivo e ON e.explosivo_key = f.explosivo_key
    WHERE l.explosivo_codigo <> e.codigo) AS lote_de_otro_explosivo;

-- V06.5 Reglas de negocio y SCD 2
SELECT
  (SELECT COUNT(*) FROM mineblast.dw_v2.fact_consumo_explosivos
    WHERE consumo_neto <> cantidad_despachada - cantidad_devuelta OR consumo_neto < 0 OR costo_clp < 0) AS consumo_mal_calculado,
  (SELECT COUNT(*) FROM mineblast.dw_v2.fact_conciliacion_inventario
    WHERE diferencia <> stock_fisico - stock_sistema OR diferencia_absoluta <> ABS(diferencia)) AS diferencia_mal_calculada,
  (SELECT COUNT(*) FROM (SELECT codigo FROM mineblast.dw_v2.dim_explosivo WHERE es_actual = TRUE
                          GROUP BY codigo HAVING COUNT(*) > 1) z) AS versiones_vigentes_repetidas,
  (SELECT COUNT(*) FROM mineblast.dw_v2.dim_explosivo a JOIN mineblast.dw_v2.dim_explosivo b
       ON a.codigo = b.codigo AND a.explosivo_key < b.explosivo_key
    WHERE a.vigente_desde <= COALESCE(b.vigente_hasta, DATE '9999-12-31')
      AND b.vigente_desde <= COALESCE(a.vigente_hasta, DATE '9999-12-31')) AS vigencias_superpuestas;

-- V06.6 Datos personales en dw_v2 (RNF09): columnas con nombre de persona
SELECT COUNT(*) AS columnas_personales
FROM mineblast.information_schema.columns
WHERE table_schema = 'dw_v2'
  AND LOWER(column_name) IN ('responsable', 'supervisor', 'solicitante', 'usuario', 'nombre_persona', 'rut');

-- V06.7 Informativo: filas por tabla de dw_v2
SELECT 'fact_consumo_explosivos' AS tabla, COUNT(*) AS filas FROM mineblast.dw_v2.fact_consumo_explosivos
UNION ALL SELECT 'fact_conciliacion_inventario', COUNT(*) FROM mineblast.dw_v2.fact_conciliacion_inventario
UNION ALL SELECT 'fact_disparo', COUNT(*) FROM mineblast.dw_v2.fact_disparo
UNION ALL SELECT 'fact_produccion', COUNT(*) FROM mineblast.dw_v2.fact_produccion
UNION ALL SELECT 'dim_explosivo', COUNT(*) FROM mineblast.dw_v2.dim_explosivo
UNION ALL SELECT 'dim_lote', COUNT(*) FROM mineblast.dw_v2.dim_lote
UNION ALL SELECT 'dim_labor', COUNT(*) FROM mineblast.dw_v2.dim_labor;
