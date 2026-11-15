# MineBlast Control v2 · Guía de puesta en marcha (Windows / PowerShell)

Esta guía lleva la versión v2 desde el parche hasta producción en AWS y deja la evidencia que pide el informe
(secciones de pruebas, SLA y despliegue). Siga los pasos en orden; cada uno dice qué guardar como evidencia.

| Paso | Qué se hace | Dónde | Tiempo aprox. | Depende de |
|---|---|---|---|---|
| 1 | Aplicar el parche y compilar | Su equipo | 20 min | — |
| 2 | Pruebas locales (unitarias, API, manual) | Su equipo | 20 min | 1 |
| 3 | Databricks: esquemas, permisos, carga DW v2 | SQL Editor | 30 min | 1 |
| 4 | AWS: RDS, secretos, IAM, ECS | Consola AWS + PowerShell | 2–3 h | 2, 3 |
| 5 | Pruebas de integración IT01–IT12 | Su equipo | 30 min | 3, 4 |
| 6 | Pruebas de interoperabilidad IO01–IO10 | Su equipo, CloudShell y consolas | 1 h | 4 |
| 7 | Medición del SLA en producción (piloto) | Monitor + KPI | 2 semanas | 4 |

---

## 1. Aplicar el parche y compilar

```powershell
cd C:\ruta\a\mineblast-control
git status                      # debe estar limpio, en la rama fix/lockfile-v11
git switch -c feat/v2-funcional
git am --3way C:\ruta\a\0001-*.patch   # el/los archivos .patch entregados
npm ci
npx tsc --noEmit                # sin errores
npm run lint
npm run build                   # "Compiled successfully"
```

Si `git am` se detiene por un conflicto: `git am --abort` y avíseme qué archivo indica. El parche **no** modifica
`package-lock.json` (solo agrega dos scripts en `package.json`), así que `npm ci` usa el lock que ya tiene.

**Evidencia:** captura de `npm run build` terminado.

## 2. Pruebas locales

```powershell
npm run prueba:unitarias        # U01–U17
npm run prueba:api              # PA01–PA24 sobre una SQLite temporal (no toca data\mineblast.db)
```

Con PostgreSQL local (opcional, base **desechable**):

```powershell
$env:DATABASE_URL = "postgres://postgres:CLAVE@localhost:5432/mb_prueba?sslmode=disable"
$env:MINEBLAST_PRUEBAS_BD_DESECHABLE = "1"
npm run prueba:api
Remove-Item Env:DATABASE_URL, Env:MINEBLAST_PRUEBAS_BD_DESECHABLE
```

**Su base del piloto (v11):** al iniciar la v2 se convierte sola al modelo v2 (las tablas antiguas quedan como
`*_v11`). Haga antes un respaldo: `npm run piloto:respaldo`.

Prueba manual (`npm run dev`, http://localhost:3000):

1. `polvorin` → Inventario → *Reabastecimiento* de EMULNOR 3000 (la unidad se completa sola en KG), lote nuevo.
2. `jefeturno` → Nuevo vale con dos líneas con lote.
3. `polvorin` → Vales → Despachar. Inventario → *Devolución* indicando el N° de vale.
4. `polvorin` → Conciliación con diferencia; `supervisor` → Generar ajuste.
5. En Inventario ya no aparecen *Despacho* ni *Ajuste* como movimientos manuales (D20).

**Evidencia:** salida completa de las dos pruebas (copie la consola a un .txt) y capturas de los pasos 1–5.

## 3. Databricks

En el SQL Editor, con su warehouse, en este orden (detalle en `databricks/LEEME.md`):

| Script | Efecto | ¿Borra? |
|---|---|---|
| `03_operacional_v2.sql` | Tablas espejo que falten (incluye `explosivos`) | No |
| `01_crear_dw_v2.sql` | Esquema `dw_v2` (10 tablas) | **Recrea solo `dw_v2`**: ejecútelo una sola vez |
| `05_permisos_unity_catalog.sql` | Permisos de la entidad `mineblast-app` (después de crearla en el paso 4) | No |
| `02_ingesta_archivos.sql` | Staging y `COPY INTO` de las planillas | No |
| `04_carga_dw_v2.sql` | Carga dimensiones y hechos (idempotente) | No |

Precios: en `precios_factores_*.csv` use el nombre del explosivo de la aplicación (`EMULNOR 3000`).
Opcional: `databricks bundle deploy` con `job_carga_diaria.yml` (ingesta 06:00 y luego carga DW v2).

**Evidencia:** captura de la tabla de controles al final de `04_carga_dw_v2.sql` (los controles deben dar 0) y de
*Catalog → mineblast → dw_v2*.

## 4. AWS

Siga `docs/DESPLIEGUE_AWS.md` (pasos 1–9). Equivalencias en PowerShell:

```powershell
$env:AWS_REGION = "sa-east-1"
$env:DATABASE_URL = "postgres://mineblast_admin:CLAVE_MAESTRA@ENDPOINT-RDS:5432/mineblast?sslmode=require"
npm run db:esquema                              # crea el esquema v2 en RDS
npm run db:migrar -- data\mineblast.db          # opcional: copia el piloto (convierte v11→v2 en una copia)
Remove-Item Env:DATABASE_URL
# Ejecute infra\aws\permisos-app.sql como mineblast_admin (psql, DBeaver o pgAdmin)
node infra\aws\desplegar.mjs v2.0.0
```

Variables nuevas ya incluidas en `infra/aws/servicio-ecs-express.json`: `MINEBLAST_PROXIES_CONFIABLES=1`
(la IP del cliente se toma de la entrada que agrega el balanceador, D19). Si su warehouse no admite
`MERGE WITH SCHEMA EVOLUTION`, agregue `MINEBLAST_DATABRICKS_SCHEMA_EVOLUTION=0` y ejecute el bloque opcional de
`03_operacional_v2.sql`.

**Evidencia (para el informe):** URL pública; capturas de ECS (servicio *Running*, 1 tarea sana), RDS (*Public
access: No*, cifrado activado, respaldo automático 7 días), Secrets Manager (nombres, no valores), CloudWatch (inicio
sin errores) y la tabla de verificación del §9 de `DESPLIEGUE_AWS.md` completada con fecha y resultado.

## 5. Pruebas de integración IT01–IT12

```powershell
$env:DATABRICKS_CLIENT_ID = "..." ; $env:DATABRICKS_CLIENT_SECRET = "..."   # o DATABRICKS_TOKEN
npm run prueba:dw -- --anio 2026 --mes 11 --url https://SERVICIO.on.aws --usuario supervisor --password **** 
```

IT02–IT05 revisan ahora `dw` (tableros) y `dw_v2` (modelo v2). **Evidencia:** carpeta
`scripts\pruebas-dw\resultados\<fecha>` completa (no contiene secretos).

## 6. Pruebas de interoperabilidad IO01–IO10

| ID | Cómo |
|---|---|
| IO01, IO02, IO03, IO08 | `npm run prueba:io -- --url https://SERVICIO.on.aws --usuario supervisor --password **** --codigo 123456` + captura de CloudWatch (buscar `SECRET`: 0 resultados) y de *Query History* filtrado por `mineblast-app` |
| IO04 | Igual, agregando `--io04 --usuario-jefe jefeturno --password-jefe ****` **antes** de cargar datos reales (crea 50 vales `IO04-…`; anúlelos después) |
| IO05 | Desde AWS CloudShell en la VPC: `$env:DATABASE_URL` de solo lectura y `--io05` |
| IO06 | Detenga el warehouse en Databricks y ejecute con `--io06` |
| IO07 | Revoque el secreto OAuth de `mineblast-app`, ejecute con `--io07`, genere uno nuevo y actualice Secrets Manager |
| IO09 | Desde su equipo (fuera de la VPC): `--rds-host ENDPOINT-RDS` |
| IO10 | Desde CloudShell en la VPC: `--rds-url-sin-tls "postgres://...?sslmode=disable"` |

**Evidencia:** carpeta `scripts\pruebas-io\resultados\<fecha>` de cada ejecución.

## 7. Medición del SLA en producción

```powershell
npm run piloto:monitor -- --url https://SERVICIO.on.aws     # déjelo corriendo durante el piloto (cada 5 min)
npm run piloto:kpi -- --desde 2026-11-23 --hasta 2026-12-06  # al cierre
```

El informe de KPI (`data\piloto\kpi-*.md`) entrega disponibilidad, oportunidad del envío, trazabilidad y
completitud contra sus metas. Con él, IT12/IO08 (latencia) y el acta firmada se completa la tabla de cumplimiento del
SLA del informe. **No registre en el informe valores que no salgan de estas salidas.**
