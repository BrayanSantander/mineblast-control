-- =====================================================================
-- MineBlast Control · Permisos mínimos en Unity Catalog
-- Ejecutar como administrador del catálogo, DESPUÉS de crear la entidad de
-- servicio `mineblast-app` (docs/DESPLIEGUE_AWS.md, paso 4). No borra datos.
-- Si el nombre no es aceptado, use el Application ID de la entidad.
-- =====================================================================

-- La aplicación (servicio ECS) escribe el espejo operacional y ejecuta el
-- pipeline v1 de los tableros (esquema dw); los tableros leen analytics.
GRANT USE CATALOG ON CATALOG mineblast TO `mineblast-app`;
GRANT USE SCHEMA, SELECT, MODIFY ON SCHEMA mineblast.operacional TO `mineblast-app`;
GRANT USE SCHEMA, SELECT, MODIFY ON SCHEMA mineblast.dw TO `mineblast-app`;
GRANT USE SCHEMA, SELECT ON SCHEMA mineblast.analytics TO `mineblast-app`;

-- dw_v2 lo carga el job diario (04_carga_dw_v2.sql) con la identidad del
-- dueño del job; la aplicación solo necesita leerlo.
GRANT USE SCHEMA, SELECT ON SCHEMA mineblast.dw_v2 TO `mineblast-app`;

-- Comprobación
SHOW GRANTS `mineblast-app` ON SCHEMA mineblast.operacional;
SHOW GRANTS `mineblast-app` ON SCHEMA mineblast.dw;
SHOW GRANTS `mineblast-app` ON SCHEMA mineblast.dw_v2;
SHOW GRANTS `mineblast-app` ON SCHEMA mineblast.analytics;
