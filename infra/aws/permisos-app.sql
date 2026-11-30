-- MineBlast Control — usuario de la aplicación con MÍNIMO PRIVILEGIO en Amazon RDS for PostgreSQL.
-- Ejecutar conectado como el usuario maestro de RDS, DESPUÉS de crear el esquema
-- (npm run db:migrar o npm run db:esquema con la cadena del usuario maestro).
-- Luego la aplicación se configura con DATABASE_URL de mineblast_app y MINEBLAST_OMITIR_DDL=1.

-- 1. Usuario de la aplicación. La clave NO se escribe en este archivo: se pasa al ejecutarlo con psql
--    (psql -v clave_app=... -f permisos-app.sql) y se guarda solo en AWS Secrets Manager.
CREATE ROLE mineblast_app LOGIN PASSWORD :'clave_app';

-- 2. Puede conectarse y usar el esquema, pero no crear ni alterar objetos.
GRANT CONNECT ON DATABASE mineblast TO mineblast_app;
GRANT USAGE ON SCHEMA public TO mineblast_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- 3. Lectura y escritura de filas en las tablas operacionales.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mineblast_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO mineblast_app;

-- 4. Auditoría de solo adición también por permisos (además de los disparadores).
REVOKE UPDATE, DELETE, TRUNCATE ON auditoria FROM mineblast_app;

-- La cabeza de la cadena de sellos solo la escribe el disparador (SECURITY DEFINER).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON auditoria_cadena FROM mineblast_app;

-- 5. Modelo v2: el kárdex y los documentos no se borran (se corrigen con un nuevo movimiento),
--    y los catálogos fijos los mantiene solo el usuario maestro (siembra de lib/esquema.ts).
REVOKE DELETE, TRUNCATE ON vale, vale_detalle, movimiento_inventario, conciliacion, existencia, lote, cola_envio
  FROM mineblast_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON rol, permiso, rol_permiso, unidad_medida, familia_explosivo,
  explosivo, turno, tipo_movimiento FROM mineblast_app;

-- 6. Comprobación: debe devolver solo SELECT e INSERT para auditoria.
SELECT privilege_type FROM information_schema.role_table_grants
 WHERE grantee = 'mineblast_app' AND table_name = 'auditoria';
