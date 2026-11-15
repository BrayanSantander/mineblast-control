-- =====================================================================
-- MineBlast Control · Capa operacional (espejo de la base de faena), modelo v2
-- Ejecutar en el SQL Editor de Databricks (Run all). NO borra datos:
-- solo crea las tablas que falten. Se puede repetir.
--
-- La aplicación escribe aquí con MERGE por registro_uuid y parámetros con
-- nombre (POST /api/sincronizacion). Respecto de la v11 se agregan:
--   vale_detalle: nro_linea, cantidad_despachada, cantidad_devuelta
--   movimientos_inventario: vale_uuid, nro_linea, conciliacion_uuid
--   explosivos: catálogo (nombre, familia, unidad) para el DW
-- En tablas creadas por la v11, MERGE WITH SCHEMA EVOLUTION agrega esas
-- columnas solo (requiere Databricks SQL / DBR 15.2 o superior). Si su
-- SQL Warehouse no lo admite, ejecute una vez el bloque OPCIONAL del final
-- y configure MINEBLAST_DATABRICKS_SCHEMA_EVOLUTION=0 en la aplicación.
-- =====================================================================
USE CATALOG mineblast;
CREATE SCHEMA IF NOT EXISTS operacional COMMENT 'Espejo de la base operacional de faena (MineBlast Control)';
USE SCHEMA operacional;

CREATE TABLE IF NOT EXISTS vales (
  registro_uuid STRING NOT NULL, numero_vale STRING, fecha_vale DATE, fecha_disparo DATE, turno STRING,
  sector STRING, labor STRING, nivel STRING, tipo STRING, tipo_diagrama STRING, supervisor STRING,
  estado STRING, fuente_origen STRING, creado_en TIMESTAMP, actualizado_en TIMESTAMP, fecha_ingesta TIMESTAMP
) COMMENT 'Vale de explosivos (cabecera)';

CREATE TABLE IF NOT EXISTS vale_detalle (
  registro_uuid STRING NOT NULL, vale_uuid STRING, nro_linea INT, explosivo STRING, cantidad DOUBLE,
  cantidad_despachada DOUBLE, cantidad_devuelta DOUBLE, unidad STRING, lote STRING,
  creado_en TIMESTAMP, fecha_ingesta TIMESTAMP
) COMMENT 'Línea del vale; (vale_uuid, nro_linea) identifica la línea';

CREATE TABLE IF NOT EXISTS movimientos_inventario (
  registro_uuid STRING NOT NULL, fecha DATE, tipo_movimiento STRING, explosivo STRING, cantidad DOUBLE,
  unidad STRING, lote STRING, vale_id INT, vale_uuid STRING, nro_linea INT, conciliacion_uuid STRING,
  observacion STRING, proveedor STRING, documento_referencia STRING, responsable STRING,
  fuente_origen STRING, creado_en TIMESTAMP, fecha_ingesta TIMESTAMP
) COMMENT 'Kárdex: cada movimiento con su documento de origen';

CREATE TABLE IF NOT EXISTS conciliaciones (
  registro_uuid STRING NOT NULL, fecha DATE, explosivo STRING, lote STRING, unidad STRING,
  stock_sistema DOUBLE, stock_fisico DOUBLE, diferencia DOUBLE, responsable STRING, observacion STRING,
  estado STRING, ajuste_generado INT, fuente_origen STRING, creado_en TIMESTAMP, fecha_ingesta TIMESTAMP
) COMMENT 'Conteo físico por lote';

CREATE TABLE IF NOT EXISTS explosivos (
  nombre STRING NOT NULL, familia STRING, unidad STRING, fecha_ingesta TIMESTAMP
) COMMENT 'Catálogo de explosivos de la aplicación (familia y unidad de control)';

-- Comprobación: columnas de cada tabla
SELECT table_name, COUNT(*) AS columnas
  FROM mineblast.information_schema.columns
 WHERE table_schema = 'operacional'
 GROUP BY table_name ORDER BY table_name;

-- ---------------------------------------------------------------------
-- OPCIONAL (solo si las tablas vienen de la v11 y su warehouse no admite
-- MERGE WITH SCHEMA EVOLUTION). Ejecutar UNA vez; si una columna ya existe,
-- Databricks lo informa y basta con omitir esa línea.
-- ALTER TABLE vale_detalle ADD COLUMNS (nro_linea INT, cantidad_despachada DOUBLE, cantidad_devuelta DOUBLE);
-- ALTER TABLE movimientos_inventario ADD COLUMNS (vale_uuid STRING, nro_linea INT, conciliacion_uuid STRING);
-- ---------------------------------------------------------------------
