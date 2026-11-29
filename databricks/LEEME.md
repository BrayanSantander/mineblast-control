# Databricks (AWS) · catálogo `mineblast`

Ejecute en el **SQL Editor** de Databricks, con su SQL Warehouse seleccionado, usando **Run all**:

| Paso | Archivo | Resultado | ¿Borra datos? |
|---|---|---|---|
| 1 | `01_crear_dw_v2.sql` | Crea `mineblast.dw_v2` con las 10 tablas del modelo dimensional v2 (6 dimensiones, 4 hechos con PK compuesta; `fact_consumo_explosivos` incluye `nro_linea`), carga turnos, origen del dato y el calendario 2022–2027. | **Sí, solo dentro de `dw_v2`** (lo recrea). No toca `dw`, `operacional` ni `analytics`. Ejecútelo una vez, antes de la primera carga. |
| 2 | `02_ingesta_archivos.sql` | Crea los volúmenes `landing.planificacion` y `landing.abastecimiento` y las tablas de `staging`; carga con `COPY INTO` los CSV que suba al volumen. En `ejemplos/` hay dos CSV de prueba. | No |
| 3 | `03_operacional_v2.sql` | Crea en `mineblast.operacional` las tablas espejo que falten (incluida `explosivos`). En tablas de la v11 la aplicación agrega las columnas nuevas sola (`MERGE WITH SCHEMA EVOLUTION`). | No |
| 4 | `04_carga_dw_v2.sql` | Carga dimensiones y hechos de `dw_v2` desde `operacional` y `staging` (idempotente, SCD 2 en precio y factor). Termina con una tabla de controles que deben dar 0. | No |
| 5 | `job_carga_diaria.yml` | (Opcional) Programa a las 06:00 la ingesta (paso 2) y luego la carga (paso 4). | No |

Requisitos: el catálogo `mineblast` debe existir y su usuario debe tener `USE CATALOG` y `CREATE SCHEMA`. La aplicación necesita `SELECT` y `MODIFY` sobre `mineblast.operacional` (ver `docs/DESPLIEGUE_AWS.md`).

**Precios:** en `precios_factores_*.csv` la columna `codigo_explosivo` debe traer el nombre del explosivo tal como aparece en la aplicación (por ejemplo `EMULNOR 3000`).

**Prueba local sin Databricks:** `scripts/pruebas-dw-v2/probar_carga_postgres.py` traduce estos scripts a PostgreSQL y verifica la carga (18 comprobaciones) con los datos que la aplicación envía durante `npm run prueba:api`.

Para la evidencia del informe: capture la salida del último paso de `01_crear_dw_v2.sql` (tablas y restricciones PRIMARY KEY / FOREIGN KEY), la tabla de controles al final de `04_carga_dw_v2.sql` y la vista **Catalog > mineblast > dw_v2**.
