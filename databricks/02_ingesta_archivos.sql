-- =====================================================================
-- MineBlast Control · Ingesta incremental de archivos (bronce → staging)
-- Requisito: haber ejecutado 01_crear_dw_v2.sql.
-- 1) Ejecute las secciones A y B una vez.
-- 2) Suba los CSV (separador «;», con encabezado), uno por área, a su volumen:
--      /Volumes/mineblast/landing/planificacion/   (avance y producción, diario)
--      /Volumes/mineblast/landing/abastecimiento/  (precios y factores, mensual)
--    En Databricks: Catalog > mineblast > landing > <volumen> > Upload to this volume.
-- 3) Ejecute la sección C cada vez que lleguen archivos nuevos (o déjela en el job diario).
--    COPY INTO recuerda los archivos ya cargados: repetirlo no duplica filas.
-- =====================================================================

USE CATALOG mineblast;

-- A. Zona de llegada de archivos y esquema de staging
CREATE SCHEMA IF NOT EXISTS landing COMMENT 'Archivos tal como llegan (capa bronce)';
CREATE VOLUME IF NOT EXISTS landing.planificacion COMMENT 'Planillas de avance y producción (Planificación)';
CREATE VOLUME IF NOT EXISTS landing.abastecimiento COMMENT 'Planillas de precios y factores (Abastecimiento)';
CREATE SCHEMA IF NOT EXISTS staging COMMENT 'Datos cargados desde archivos, antes de conformar';

-- B. Tablas de staging
CREATE TABLE IF NOT EXISTS staging.avance_produccion (
  fecha DATE, labor STRING, sector STRING, nivel STRING, turno STRING, disparo_id STRING,
  metros_avance DECIMAL(10,2), toneladas DECIMAL(12,2), viajes INT,
  archivo_origen STRING, cargado_en TIMESTAMP
) COMMENT 'Avance topográfico y producción por disparo (Planificación)';

CREATE TABLE IF NOT EXISTS staging.precios_factores (
  codigo_explosivo STRING, precio_unitario_clp DECIMAL(12,2), factor_equivalencia DECIMAL(8,4),
  vigente_desde DATE, archivo_origen STRING, cargado_en TIMESTAMP
) COMMENT 'Precios y factores de equivalencia con vigencia (Abastecimiento)';

-- C. Carga incremental (falla si la carpeta aún no tiene archivos: súbalos primero)
COPY INTO staging.avance_produccion
FROM (
  SELECT CAST(fecha AS DATE)                    AS fecha,
         labor, sector, nivel, turno, disparo_id,
         CAST(metros_avance AS DECIMAL(10,2))   AS metros_avance,
         CAST(toneladas AS DECIMAL(12,2))       AS toneladas,
         CAST(viajes AS INT)                    AS viajes,
         _metadata.file_name                    AS archivo_origen,
         current_timestamp()                    AS cargado_en
  FROM '/Volumes/mineblast/landing/planificacion/'
)
FILEFORMAT = CSV
FORMAT_OPTIONS ('header' = 'true', 'delimiter' = ';');

COPY INTO staging.precios_factores
FROM (
  SELECT codigo_explosivo,
         CAST(precio_unitario_clp AS DECIMAL(12,2)) AS precio_unitario_clp,
         CAST(factor_equivalencia AS DECIMAL(8,4))  AS factor_equivalencia,
         CAST(vigente_desde AS DATE)                AS vigente_desde,
         _metadata.file_name                        AS archivo_origen,
         current_timestamp()                        AS cargado_en
  FROM '/Volumes/mineblast/landing/abastecimiento/'
)
FILEFORMAT = CSV
FORMAT_OPTIONS ('header' = 'true', 'delimiter' = ';');

-- D. Control de calidad de lo cargado hoy (ambas cuentas deben ser 0)
SELECT
  SUM(CASE WHEN fecha IS NULL OR labor IS NULL OR disparo_id IS NULL THEN 1 ELSE 0 END) AS filas_sin_clave,
  SUM(CASE WHEN metros_avance < 0 OR toneladas < 0 THEN 1 ELSE 0 END)                   AS medidas_imposibles
FROM staging.avance_produccion
WHERE cargado_en >= current_date();
