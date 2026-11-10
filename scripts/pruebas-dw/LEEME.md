# Pruebas de integración con Databricks (IT01–IT12)

Un solo comando ejecuta todas las verificaciones del Data Warehouse y deja la evidencia en una carpeta.

## Preparación (una vez)

1. En la carpeta del proyecto, `npm install`.
2. Cree o edite `.env.local` y agregue:
   ```
   DATABRICKS_TOKEN=dapi...su token...
   ```
3. Encienda el SQL Warehouse en Databricks (o deje que arranque solo con la primera consulta; tarda 1–3 min).

## Ejecución

En una terminal deje la aplicación corriendo:

```bash
npm run dev
```

En otra terminal, en la misma carpeta:

```bash
npm run prueba:dw -- --anio 2026 --mes 11 --usuario supervisor --password SU_CLAVE
```

- `--anio` y `--mes`: el período que se va a contrastar (use el mes del piloto).
- `--usuario` y `--password`: una cuenta con rol **Supervisor**.
- `--sin-pipeline`: omite las 3 ejecuciones del proceso de carga (IT06).

## Qué verifica

| ID | Prueba |
|---|---|
| IT01 | Conexión al SQL Warehouse con el token |
| IT02 | Existen las 4 tablas de hechos y las 5 dimensiones |
| IT03 | Todo vale y conciliación de la aplicación llegó al DW |
| IT04 | Integridad referencial y grano del modelo dimensional |
| IT05 | Reglas de negocio y ausencia de datos personales en el DW |
| IT06 | Idempotencia: 3 cargas seguidas no cambian los totales |
| IT07 | Los reintentos de envío no duplican registros |
| IT08 | La vista de costo tiene las mismas filas que el hecho |
| IT09 | Las cifras del panel coinciden con el cálculo SQL independiente |
| IT10 | Las cifras del reporte (origen del PDF) coinciden con el SQL |
| IT11 | Se responden las preguntas analíticas PA01–PA12 |
| IT12 | Tiempo de respuesta p95 del panel y del reporte ≤ 5 s |

## Resultado

Queda en `scripts/pruebas-dw/resultados/<fecha-hora>/`:

- `resumen.md`: tabla de veredictos para pegar en el informe.
- `consultas/`: el resultado completo de cada consulta (evidencia).
- `concordancia.json`, `latencias.json`, `referencia_sql.json`.

Comprima esa carpeta y envíela. **No contiene el token.**

Para cerrar IT10, descargue el PDF del mismo mes en la pantalla Reportes y compare sus cifras con la columna «Reporte/PDF» de `resumen.md`.
