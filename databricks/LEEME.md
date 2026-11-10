# Databricks (AWS) · catálogo `mineblast`

Ejecute en el **SQL Editor** de Databricks, con su SQL Warehouse seleccionado, usando **Run all**:

| Paso | Archivo | Resultado |
|---|---|---|
| 1 | `01_crear_dw_v2.sql` | Crea el esquema `mineblast.dw_v2` con las 10 tablas del modelo v2 (6 dimensiones, 4 hechos con PK compuesta), carga turnos, origen del dato y el calendario 2022–2027, y muestra al final las tablas y sus claves. No toca el esquema `dw` actual. Se puede repetir. |
| 2 | `02_ingesta_archivos.sql` | Crea el volumen `landing.archivos` y las tablas de `staging`; carga con `COPY INTO` los CSV que suba al volumen. En `ejemplos/` hay dos CSV de prueba. |
| 3 | `job_carga_diaria.yml` | (Opcional) Programa la ingesta todos los días a las 06:00. |

Requisitos: el catálogo `mineblast` debe existir (ya existe en el proyecto) y su usuario debe tener permisos `USE CATALOG` y `CREATE SCHEMA` sobre él.

Para la evidencia del informe: capture la salida del último paso de `01_crear_dw_v2.sql` (lista de tablas y restricciones PRIMARY KEY / FOREIGN KEY) y la vista **Catalog > mineblast > dw_v2**.
