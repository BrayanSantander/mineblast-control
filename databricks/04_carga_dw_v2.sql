-- =====================================================================
-- MineBlast Control · Carga del Data Warehouse v2 (mineblast.dw_v2)
--
-- Origen:  mineblast.operacional (espejo que escribe la aplicación)
--          mineblast.staging     (planillas de Planificación y Abastecimiento)
-- Destino: mineblast.dw_v2       (01_crear_dw_v2.sql)
--
-- Idempotente: cada paso inserta lo que falta o actualiza con MERGE por la
-- clave natural / la PK compuesta, así que repetir la carga no duplica.
-- No borra datos. Se ejecuta a mano (Run all) o como tarea del job diario
-- después de 02_ingesta_archivos.sql.
--
-- SQL estándar (MERGE, EXTRACT, CAST, ROW_NUMBER; NULLIF('', '') = texto nulo): el mismo texto se probó
-- en PostgreSQL 16 quitando el prefijo "mineblast." (ver
-- scripts/pruebas-dw-v2/). Requiere que el catálogo de explosivos esté en
-- mineblast.operacional.explosivos (lo envía la aplicación al sincronizar).
--
-- Precios: staging.precios_factores.codigo_explosivo debe traer el NOMBRE
-- del explosivo tal como aparece en la aplicación (ej. EMULNOR 3000).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. dim_explosivo (SCD tipo 2 en precio y factor)
-- ---------------------------------------------------------------------

-- 1a. Cierra la versión vigente cuando llega un precio o factor distinto con vigencia posterior.
MERGE INTO mineblast.dw_v2.dim_explosivo AS d
USING (
  SELECT a.explosivo_key, CAST(n.vigente_desde - INTERVAL '1' DAY AS DATE) AS hasta
    FROM mineblast.dw_v2.dim_explosivo a
    JOIN (
      SELECT codigo, precio_unitario_clp, factor_equivalencia, vigente_desde
        FROM (
          SELECT UPPER(TRIM(codigo_explosivo)) AS codigo, precio_unitario_clp, factor_equivalencia, vigente_desde,
                 ROW_NUMBER() OVER (PARTITION BY UPPER(TRIM(codigo_explosivo)) ORDER BY vigente_desde DESC, cargado_en DESC) AS rn
            FROM mineblast.staging.precios_factores
           WHERE vigente_desde <= CURRENT_DATE
        ) p
       WHERE rn = 1
    ) n ON n.codigo = a.codigo
   WHERE a.es_actual = TRUE
     AND n.vigente_desde > a.vigente_desde
     AND (COALESCE(a.precio_unitario_clp, -1) <> COALESCE(n.precio_unitario_clp, -1)
          OR COALESCE(a.factor_equivalencia, -1) <> COALESCE(n.factor_equivalencia, -1))
) AS c
ON d.explosivo_key = c.explosivo_key
WHEN MATCHED THEN UPDATE SET vigente_hasta = c.hasta, es_actual = FALSE;

-- 1b. Inserta la versión vigente de cada explosivo que no la tenga (productos nuevos y versiones nuevas).
--     La primera versión rige desde 2022-01-01, para que todo vale histórico tenga precio y factor.
INSERT INTO mineblast.dw_v2.dim_explosivo
  (codigo, nombre, familia, unidad, precio_unitario_clp, factor_equivalencia, vigente_desde, vigente_hasta, es_actual)
SELECT x.codigo,
       x.codigo,
       COALESCE(cat.familia, 'Sin clasificar'),
       COALESCE(cat.unidad, x.unidad, 'S/U'),
       pr.precio_unitario_clp,
       pr.factor_equivalencia,
       CASE WHEN h.codigo IS NOT NULL THEN COALESCE(pr.vigente_desde, CURRENT_DATE) ELSE DATE '2022-01-01' END,
       CAST(NULL AS DATE),
       TRUE
  FROM (
    SELECT codigo, MAX(unidad) AS unidad
      FROM (
        SELECT UPPER(TRIM(nombre)) AS codigo, UPPER(TRIM(unidad)) AS unidad FROM mineblast.operacional.explosivos
        UNION ALL SELECT UPPER(TRIM(explosivo)), UPPER(TRIM(unidad)) FROM mineblast.operacional.vale_detalle
        UNION ALL SELECT UPPER(TRIM(explosivo)), UPPER(TRIM(unidad)) FROM mineblast.operacional.movimientos_inventario
        UNION ALL SELECT UPPER(TRIM(explosivo)), UPPER(TRIM(unidad)) FROM mineblast.operacional.conciliaciones
      ) t
     WHERE codigo IS NOT NULL AND codigo <> ''
     GROUP BY codigo
  ) x
  LEFT JOIN mineblast.operacional.explosivos cat ON UPPER(TRIM(cat.nombre)) = x.codigo
  LEFT JOIN (
    SELECT codigo, precio_unitario_clp, factor_equivalencia, vigente_desde
      FROM (
        SELECT UPPER(TRIM(codigo_explosivo)) AS codigo, precio_unitario_clp, factor_equivalencia, vigente_desde,
               ROW_NUMBER() OVER (PARTITION BY UPPER(TRIM(codigo_explosivo)) ORDER BY vigente_desde DESC, cargado_en DESC) AS rn
          FROM mineblast.staging.precios_factores
         WHERE vigente_desde <= CURRENT_DATE
      ) p
     WHERE rn = 1
  ) pr ON pr.codigo = x.codigo
  LEFT JOIN (SELECT DISTINCT codigo FROM mineblast.dw_v2.dim_explosivo) h ON h.codigo = x.codigo
 WHERE NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_explosivo a WHERE a.codigo = x.codigo AND a.es_actual = TRUE);

-- 1c. Familia y unidad del catálogo (pueden corregirse en la aplicación).
MERGE INTO mineblast.dw_v2.dim_explosivo AS d
USING (SELECT UPPER(TRIM(nombre)) AS codigo, MAX(familia) AS familia, MAX(UPPER(TRIM(unidad))) AS unidad
         FROM mineblast.operacional.explosivos GROUP BY UPPER(TRIM(nombre))) AS c
ON d.codigo = c.codigo AND d.es_actual = TRUE
WHEN MATCHED AND (d.familia <> c.familia OR d.unidad <> c.unidad) THEN UPDATE SET familia = c.familia, unidad = c.unidad;

-- ---------------------------------------------------------------------
-- 2. dim_lote (con el proveedor del ingreso)
-- ---------------------------------------------------------------------
INSERT INTO mineblast.dw_v2.dim_lote (codigo_lote, explosivo_codigo, proveedor, fecha_vencimiento)
SELECT l.codigo_lote, l.explosivo_codigo, MAX(l.proveedor), CAST(NULL AS DATE)
  FROM (
    SELECT UPPER(TRIM(lote)) AS codigo_lote, UPPER(TRIM(explosivo)) AS explosivo_codigo, NULLIF('', '') AS proveedor
      FROM mineblast.operacional.vale_detalle
    UNION ALL
    SELECT UPPER(TRIM(lote)), UPPER(TRIM(explosivo)), CASE WHEN tipo_movimiento = 'REABASTECIMIENTO' THEN TRIM(proveedor) END
      FROM mineblast.operacional.movimientos_inventario
    UNION ALL
    SELECT UPPER(TRIM(lote)), UPPER(TRIM(explosivo)), NULLIF('', '')
      FROM mineblast.operacional.conciliaciones
  ) l
 WHERE l.codigo_lote IS NOT NULL AND l.codigo_lote <> '' AND l.explosivo_codigo IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_lote d
                    WHERE d.codigo_lote = l.codigo_lote AND d.explosivo_codigo = l.explosivo_codigo)
 GROUP BY l.codigo_lote, l.explosivo_codigo;

MERGE INTO mineblast.dw_v2.dim_lote AS d
USING (SELECT UPPER(TRIM(lote)) AS codigo_lote, UPPER(TRIM(explosivo)) AS explosivo_codigo, MAX(TRIM(proveedor)) AS proveedor
         FROM mineblast.operacional.movimientos_inventario
        WHERE tipo_movimiento = 'REABASTECIMIENTO' AND proveedor IS NOT NULL AND TRIM(proveedor) <> ''
        GROUP BY UPPER(TRIM(lote)), UPPER(TRIM(explosivo))) AS p
ON d.codigo_lote = p.codigo_lote AND d.explosivo_codigo = p.explosivo_codigo
WHEN MATCHED AND d.proveedor IS NULL THEN UPDATE SET proveedor = p.proveedor;

-- ---------------------------------------------------------------------
-- 3. dim_labor (jerarquía sector → labor, con nivel)
-- ---------------------------------------------------------------------
INSERT INTO mineblast.dw_v2.dim_labor (labor, nivel, sector)
SELECT DISTINCT x.labor, x.nivel, x.sector
  FROM (
    SELECT UPPER(TRIM(labor)) AS labor, NULLIF(UPPER(TRIM(nivel)), '') AS nivel,
           COALESCE(NULLIF(UPPER(TRIM(sector)), ''), 'SIN SECTOR') AS sector
      FROM mineblast.operacional.vales
    UNION ALL
    SELECT UPPER(TRIM(labor)), NULLIF(UPPER(TRIM(nivel)), ''), COALESCE(NULLIF(UPPER(TRIM(sector)), ''), 'SIN SECTOR')
      FROM mineblast.staging.avance_produccion
  ) x
 WHERE x.labor IS NOT NULL AND x.labor <> ''
   AND NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.dim_labor d
                    WHERE d.labor = x.labor AND COALESCE(d.nivel, '') = COALESCE(x.nivel, '') AND d.sector = x.sector);

-- ---------------------------------------------------------------------
-- 4. fact_consumo_explosivos (grano: una línea de vale despachada)
-- ---------------------------------------------------------------------
MERGE INTO mineblast.dw_v2.fact_consumo_explosivos AS f
USING (
  SELECT CAST(EXTRACT(YEAR FROM s.fecha_vale) * 10000 + EXTRACT(MONTH FROM s.fecha_vale) * 100 + EXTRACT(DAY FROM s.fecha_vale) AS INT) AS fecha_key,
         COALESCE(dv.explosivo_key, dc.explosivo_key) AS explosivo_key,
         dl.lote_key,
         db.labor_key,
         CASE WHEN UPPER(SUBSTRING(TRIM(s.turno), 1, 1)) = 'N' THEN 2 ELSE 1 END AS turno_key,
         CASE WHEN UPPER(COALESCE(s.fuente_origen, '')) LIKE 'SINTETICO%' THEN 1 ELSE 2 END AS origen_key,
         s.numero_vale,
         CAST(s.nro_linea AS SMALLINT) AS nro_linea,
         CAST(s.despachada AS DECIMAL(12,3)) AS cantidad_despachada,
         CAST(s.devuelta AS DECIMAL(12,3)) AS cantidad_devuelta,
         CAST(s.despachada - s.devuelta AS DECIMAL(12,3)) AS consumo_neto,
         CAST((s.despachada - s.devuelta) * COALESCE(dv.precio_unitario_clp, dc.precio_unitario_clp, 0) AS DECIMAL(14,2)) AS costo_clp,
         CAST((s.despachada - s.devuelta) * COALESCE(dv.factor_equivalencia, dc.factor_equivalencia, 1) AS DECIMAL(12,3)) AS cantidad_equivalente
    FROM (
      SELECT v.fecha_vale, v.turno, v.fuente_origen, v.numero_vale,
             UPPER(TRIM(v.labor)) AS labor, NULLIF(UPPER(TRIM(v.nivel)), '') AS nivel,
             COALESCE(NULLIF(UPPER(TRIM(v.sector)), ''), 'SIN SECTOR') AS sector,
             UPPER(TRIM(d.explosivo)) AS explosivo, UPPER(TRIM(d.lote)) AS lote,
             -- Líneas de la v11 sin nro_linea: se numeran en el orden de creación.
             COALESCE(d.nro_linea, ROW_NUMBER() OVER (PARTITION BY d.vale_uuid ORDER BY d.creado_en, d.registro_uuid)) AS nro_linea,
             COALESCE(d.cantidad_despachada, CASE WHEN v.estado = 'DESPACHADO' THEN d.cantidad END) AS despachada,
             COALESCE(d.cantidad_devuelta, 0) AS devuelta
        FROM mineblast.operacional.vale_detalle d
        JOIN mineblast.operacional.vales v ON v.registro_uuid = d.vale_uuid
    ) s
    JOIN mineblast.dw_v2.dim_fecha df
      ON df.fecha_key = CAST(EXTRACT(YEAR FROM s.fecha_vale) * 10000 + EXTRACT(MONTH FROM s.fecha_vale) * 100 + EXTRACT(DAY FROM s.fecha_vale) AS INT)
    JOIN mineblast.dw_v2.dim_explosivo dc ON dc.codigo = s.explosivo AND dc.es_actual = TRUE
    LEFT JOIN mineblast.dw_v2.dim_explosivo dv
      ON dv.codigo = s.explosivo AND dv.vigente_desde <= s.fecha_vale AND (dv.vigente_hasta IS NULL OR s.fecha_vale <= dv.vigente_hasta)
    JOIN mineblast.dw_v2.dim_lote dl ON dl.codigo_lote = s.lote AND dl.explosivo_codigo = s.explosivo
    JOIN mineblast.dw_v2.dim_labor db ON db.labor = s.labor AND COALESCE(db.nivel, '') = COALESCE(s.nivel, '') AND db.sector = s.sector
   WHERE s.despachada > 0 AND s.numero_vale IS NOT NULL
) AS o
-- Se empareja por la clave natural de la línea (origen, folio, nro_linea): si cambia la versión
-- vigente del explosivo (SCD 2) la fila se actualiza en vez de duplicarse.
ON f.origen_key = o.origen_key AND f.numero_vale = o.numero_vale AND f.nro_linea = o.nro_linea
WHEN MATCHED THEN UPDATE SET
  fecha_key = o.fecha_key, explosivo_key = o.explosivo_key, lote_key = o.lote_key, labor_key = o.labor_key, turno_key = o.turno_key,
  cantidad_despachada = o.cantidad_despachada, cantidad_devuelta = o.cantidad_devuelta, consumo_neto = o.consumo_neto,
  costo_clp = o.costo_clp, cantidad_equivalente = o.cantidad_equivalente
WHEN NOT MATCHED THEN INSERT
  (fecha_key, explosivo_key, lote_key, labor_key, turno_key, origen_key, numero_vale, nro_linea,
   cantidad_despachada, cantidad_devuelta, consumo_neto, costo_clp, cantidad_equivalente)
VALUES
  (o.fecha_key, o.explosivo_key, o.lote_key, o.labor_key, o.turno_key, o.origen_key, o.numero_vale, o.nro_linea,
   o.cantidad_despachada, o.cantidad_devuelta, o.consumo_neto, o.costo_clp, o.cantidad_equivalente);

-- ---------------------------------------------------------------------
-- 5. fact_conciliacion_inventario (instantánea: último conteo del día por lote)
-- ---------------------------------------------------------------------
MERGE INTO mineblast.dw_v2.fact_conciliacion_inventario AS f
USING (
  SELECT CAST(EXTRACT(YEAR FROM c.fecha) * 10000 + EXTRACT(MONTH FROM c.fecha) * 100 + EXTRACT(DAY FROM c.fecha) AS INT) AS fecha_key,
         COALESCE(dv.explosivo_key, dc.explosivo_key) AS explosivo_key,
         dl.lote_key,
         CASE WHEN UPPER(COALESCE(c.fuente_origen, '')) LIKE 'SINTETICO%' THEN 1 ELSE 2 END AS origen_key,
         CAST(c.stock_sistema AS DECIMAL(12,3)) AS stock_sistema,
         CAST(c.stock_fisico AS DECIMAL(12,3)) AS stock_fisico,
         CAST(c.diferencia AS DECIMAL(12,3)) AS diferencia,
         CAST(ABS(c.diferencia) AS DECIMAL(12,3)) AS diferencia_absoluta,
         (c.estado = 'AJUSTADA' OR COALESCE(c.ajuste_generado, 0) = 1) AS con_ajuste
    FROM (
      SELECT x.*, ROW_NUMBER() OVER (PARTITION BY x.fecha, x.explosivo_n, x.lote_n ORDER BY x.creado_en DESC, x.registro_uuid DESC) AS rn
        FROM (SELECT k.*, UPPER(TRIM(k.explosivo)) AS explosivo_n, UPPER(TRIM(k.lote)) AS lote_n
                FROM mineblast.operacional.conciliaciones k) x
    ) c
    JOIN mineblast.dw_v2.dim_fecha df
      ON df.fecha_key = CAST(EXTRACT(YEAR FROM c.fecha) * 10000 + EXTRACT(MONTH FROM c.fecha) * 100 + EXTRACT(DAY FROM c.fecha) AS INT)
    JOIN mineblast.dw_v2.dim_explosivo dc ON dc.codigo = c.explosivo_n AND dc.es_actual = TRUE
    LEFT JOIN mineblast.dw_v2.dim_explosivo dv
      ON dv.codigo = c.explosivo_n AND dv.vigente_desde <= c.fecha AND (dv.vigente_hasta IS NULL OR c.fecha <= dv.vigente_hasta)
    JOIN mineblast.dw_v2.dim_lote dl ON dl.codigo_lote = c.lote_n AND dl.explosivo_codigo = c.explosivo_n
   WHERE c.rn = 1
) AS o
-- Clave natural: fecha de corte, lote (que determina el explosivo) y origen.
ON f.fecha_key = o.fecha_key AND f.lote_key = o.lote_key AND f.origen_key = o.origen_key
WHEN MATCHED THEN UPDATE SET
  explosivo_key = o.explosivo_key,
  stock_sistema = o.stock_sistema, stock_fisico = o.stock_fisico, diferencia = o.diferencia,
  diferencia_absoluta = o.diferencia_absoluta, con_ajuste = o.con_ajuste
WHEN NOT MATCHED THEN INSERT
  (fecha_key, explosivo_key, lote_key, origen_key, stock_sistema, stock_fisico, diferencia, diferencia_absoluta, con_ajuste)
VALUES
  (o.fecha_key, o.explosivo_key, o.lote_key, o.origen_key, o.stock_sistema, o.stock_fisico, o.diferencia, o.diferencia_absoluta, o.con_ajuste);

-- ---------------------------------------------------------------------
-- 6. fact_disparo y fact_produccion (planillas de Planificación; origen 3)
-- ---------------------------------------------------------------------
MERGE INTO mineblast.dw_v2.fact_disparo AS f
USING (
  SELECT CAST(EXTRACT(YEAR FROM a.fecha) * 10000 + EXTRACT(MONTH FROM a.fecha) * 100 + EXTRACT(DAY FROM a.fecha) AS INT) AS fecha_key,
         db.labor_key, a.turno_key, 3 AS origen_key, a.disparo_id,
         CAST(a.metros_avance AS DECIMAL(10,2)) AS metros_avance, 1 AS cantidad_disparos
    FROM (
      SELECT p.*, CASE WHEN UPPER(SUBSTRING(TRIM(p.turno), 1, 1)) = 'N' THEN 2 ELSE 1 END AS turno_key,
             UPPER(TRIM(p.labor)) AS labor_n, NULLIF(UPPER(TRIM(p.nivel)), '') AS nivel_n,
             COALESCE(NULLIF(UPPER(TRIM(p.sector)), ''), 'SIN SECTOR') AS sector_n,
             ROW_NUMBER() OVER (PARTITION BY p.fecha, UPPER(TRIM(p.labor)), p.turno, p.disparo_id ORDER BY p.cargado_en DESC) AS rn
        FROM mineblast.staging.avance_produccion p
       WHERE p.fecha IS NOT NULL AND p.disparo_id IS NOT NULL AND p.metros_avance >= 0
    ) a
    JOIN mineblast.dw_v2.dim_fecha df
      ON df.fecha_key = CAST(EXTRACT(YEAR FROM a.fecha) * 10000 + EXTRACT(MONTH FROM a.fecha) * 100 + EXTRACT(DAY FROM a.fecha) AS INT)
    JOIN mineblast.dw_v2.dim_labor db ON db.labor = a.labor_n AND COALESCE(db.nivel, '') = COALESCE(a.nivel_n, '') AND db.sector = a.sector_n
   WHERE a.rn = 1
) AS o
ON f.fecha_key = o.fecha_key AND f.labor_key = o.labor_key AND f.turno_key = o.turno_key AND f.origen_key = o.origen_key AND f.disparo_id = o.disparo_id
WHEN MATCHED THEN UPDATE SET metros_avance = o.metros_avance, cantidad_disparos = o.cantidad_disparos
WHEN NOT MATCHED THEN INSERT (fecha_key, labor_key, turno_key, origen_key, disparo_id, metros_avance, cantidad_disparos)
VALUES (o.fecha_key, o.labor_key, o.turno_key, o.origen_key, o.disparo_id, o.metros_avance, o.cantidad_disparos);

MERGE INTO mineblast.dw_v2.fact_produccion AS f
USING (
  SELECT CAST(EXTRACT(YEAR FROM a.fecha) * 10000 + EXTRACT(MONTH FROM a.fecha) * 100 + EXTRACT(DAY FROM a.fecha) AS INT) AS fecha_key,
         db.labor_key, a.turno_key, 3 AS origen_key, a.disparo_id,
         CAST(a.toneladas AS DECIMAL(12,2)) AS toneladas, CAST(a.viajes AS INT) AS viajes
    FROM (
      SELECT p.*, CASE WHEN UPPER(SUBSTRING(TRIM(p.turno), 1, 1)) = 'N' THEN 2 ELSE 1 END AS turno_key,
             UPPER(TRIM(p.labor)) AS labor_n, NULLIF(UPPER(TRIM(p.nivel)), '') AS nivel_n,
             COALESCE(NULLIF(UPPER(TRIM(p.sector)), ''), 'SIN SECTOR') AS sector_n,
             ROW_NUMBER() OVER (PARTITION BY p.fecha, UPPER(TRIM(p.labor)), p.turno, p.disparo_id ORDER BY p.cargado_en DESC) AS rn
        FROM mineblast.staging.avance_produccion p
       WHERE p.fecha IS NOT NULL AND p.disparo_id IS NOT NULL AND p.toneladas >= 0 AND p.viajes >= 0
    ) a
    JOIN mineblast.dw_v2.dim_fecha df
      ON df.fecha_key = CAST(EXTRACT(YEAR FROM a.fecha) * 10000 + EXTRACT(MONTH FROM a.fecha) * 100 + EXTRACT(DAY FROM a.fecha) AS INT)
    JOIN mineblast.dw_v2.dim_labor db ON db.labor = a.labor_n AND COALESCE(db.nivel, '') = COALESCE(a.nivel_n, '') AND db.sector = a.sector_n
   WHERE a.rn = 1
) AS o
ON f.fecha_key = o.fecha_key AND f.labor_key = o.labor_key AND f.turno_key = o.turno_key AND f.origen_key = o.origen_key AND f.disparo_id = o.disparo_id
WHEN MATCHED THEN UPDATE SET toneladas = o.toneladas, viajes = o.viajes
WHEN NOT MATCHED THEN INSERT (fecha_key, labor_key, turno_key, origen_key, disparo_id, toneladas, viajes)
VALUES (o.fecha_key, o.labor_key, o.turno_key, o.origen_key, o.disparo_id, o.toneladas, o.viajes);

-- ---------------------------------------------------------------------
-- 7. Comprobaciones (deben dar 0 en las columnas "faltantes"/"duplicados")
-- ---------------------------------------------------------------------
SELECT 'lineas_despachadas_sin_hecho' AS control, COUNT(*) AS valor
  FROM mineblast.operacional.vale_detalle d
  JOIN mineblast.operacional.vales v ON v.registro_uuid = d.vale_uuid
 WHERE COALESCE(d.cantidad_despachada, CASE WHEN v.estado = 'DESPACHADO' THEN d.cantidad END) > 0
   AND NOT EXISTS (SELECT 1 FROM mineblast.dw_v2.fact_consumo_explosivos f
                    WHERE f.numero_vale = v.numero_vale AND f.origen_key IN (1, 2))
UNION ALL
SELECT 'explosivos_con_dos_versiones_vigentes', COUNT(*)
  FROM (SELECT codigo FROM mineblast.dw_v2.dim_explosivo WHERE es_actual = TRUE GROUP BY codigo HAVING COUNT(*) > 1) z
UNION ALL
SELECT 'consumo_neto_negativo', COUNT(*) FROM mineblast.dw_v2.fact_consumo_explosivos WHERE consumo_neto < 0
UNION ALL
SELECT 'filas_fact_consumo', COUNT(*) FROM mineblast.dw_v2.fact_consumo_explosivos
UNION ALL
SELECT 'filas_fact_conciliacion', COUNT(*) FROM mineblast.dw_v2.fact_conciliacion_inventario;
