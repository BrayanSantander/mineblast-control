# Arquitectura real de MineBlast Control

Este documento describe lo que **existe en el código** y distingue lo que está desplegado de lo que solo está
preparado. Estado al 26-11-2026.

## 1. Componentes

| Capa | Tecnología (versión del repositorio) | Dónde está | Estado |
|---|---|---|---|
| Pantallas | Next.js 16.3 (App Router), React 19.2, TypeScript, Tailwind CSS 4, lucide-react, Recharts | `app/**/page.tsx`, `components/` | Implementado |
| PWA sin conexión | Service worker propio, manifiesto, cola en IndexedDB | `public/sw.js`, `app/manifest.ts`, `lib/cola-offline.ts`, `lib/sesion.ts` | Implementado y probado en Chrome |
| API | Route Handlers de Next.js; validación, RBAC y transacciones en el servidor | `app/api/**/route.ts`, `lib/autorizacion.ts`, `lib/operacion.ts` | Implementado |
| Seguridad transversal | `proxy.ts`: HTTPS, CSP y cabeceras, CSRF por origen, límite por IP, sesión | `proxy.ts`, `lib/seguridad.ts` | Implementado |
| Base operacional | SQLite (puesto local, piloto, demo) o PostgreSQL 16 (Amazon RDS) con el mismo SQL | `lib/db.ts`, `lib/sql-dialecto.ts`, `lib/esquema.ts` | Implementado; RDS **no desplegado** |
| Integración | Cola `cola_envio` → MERGE parametrizado a `mineblast.operacional` | `app/api/sincronizacion/route.ts`, `lib/databricks.ts` | Implementado; probado con simulador |
| Analítica | Databricks SQL Warehouse (AWS), Unity Catalog `mineblast` | `databricks/`, `lib/pipeline-dw.ts` | Esquemas y scripts listos; DW v1 cargado en el piloto; DW v2 por ejecutar |
| Reportes | jsPDF + html2canvas en el navegador | `app/reportes/page.tsx`, `app/api/reportes/mensual` | Implementado |
| Despliegue | Docker (3 etapas, usuario `node`), ECS Fargate Express Mode, ECR, Secrets Manager, CloudWatch | `Dockerfile`, `infra/aws/`, `docs/DESPLIEGUE_AWS.md` | Preparado; **no desplegado** |

No forman parte de la solución: Vercel (solo se cita su documentación de Next.js) ni MySQL (alternativa descartada).

## 2. Flujo de un vale

1. **Tablet (Jefe de turno).** `app/vales/page.tsx` arma el vale y genera su `registro_uuid`. Con red: `POST /api/vales`.
   Sin red: el vale queda en IndexedDB (`mineblast-offline/pendientes`) y se reenvía al reconectar con la misma
   sesión; el servidor reconoce el UUID y nunca duplica.
2. **API.** `proxy.ts` verifica origen, límite y sesión; el Route Handler verifica permiso, valida contra los
   catálogos (explosivo, unidad, lote, turno, labor) y escribe `vale` + `vale_detalle (vale_id, nro_linea)` en una
   transacción, con auditoría encadenada y una entrada en `cola_envio`.
3. **Polvorín.** `POST /api/despachos`: por cada línea verifica saldo con bloqueo, crea el movimiento DESPACHO ligado a
   `(vale_id, nro_linea)`, descuenta `existencia` y deja el vale DESPACHADO. Devoluciones (`/api/movimientos`) y
   cierre (`/api/vales/estado`) siguen la misma regla.
4. **Conciliación.** El conteo físico crea `conciliacion`; el ajuste lo autoriza otro usuario con permiso, solo si el
   saldo no cambió, y genera un único movimiento AJUSTE ligado a la conciliación.
5. **Envío a la central.** `POST /api/sincronizacion` recorre `cola_envio` y hace MERGE por `registro_uuid` en
   `mineblast.operacional` con parámetros con nombre; luego ejecuta el pipeline del DW v1. Lo que no llega queda
   pendiente con su error.
6. **Analítica.** `04_carga_dw_v2.sql` (job diario) carga el DW v2; el panel y el reporte consultan `mineblast.dw` y
   `mineblast.analytics` e informan el origen del dato (operacional o sintético).

## 3. Modelo de datos

- **Operacional v2 (22 tablas):** seguridad (`rol`, `permiso`, `rol_permiso`, `usuario`, `sesion`, `solicitud_acceso`),
  catálogos (`unidad_medida`, `familia_explosivo`, `explosivo`, `proveedor`, `lote`, `sector`, `labor`, `turno`,
  `tipo_movimiento`), operación (`vale`, `vale_detalle`, `movimiento_inventario`, `existencia`, `conciliacion`),
  control (`auditoria`, `auditoria_cadena`, `cola_envio`). Una base v11 se convierte sola al iniciar.
- **Dimensional:** DW v1 `mineblast.dw` (tableros actuales) y DW v2 `mineblast.dw_v2` (4 hechos con PK compuesta,
  6 dimensiones, SCD 2 en precio y factor). Detalle en `databricks/LEEME.md`.

## 4. Variables de entorno

Ver `.env.example`. Las críticas: `MINEBLAST_SESSION_SECRET` (obligatoria en producción), `DATABASE_URL` (RDS),
`DATABRICKS_*` (warehouse y credencial), `MINEBLAST_PROXIES_CONFIABLES` (1 detrás del balanceador),
`MINEBLAST_DATA_DIR` (carpeta de la base SQLite).

## 5. Limitaciones conocidas

- AWS y la ejecución contra Databricks real están pendientes (IT01–IT12, IO01–IO10).
- La sincronización ejecuta el pipeline del DW v1 dentro de la misma petición (puede tardar con el warehouse frío).
- El DW v1 calcula claves con `MAX()+ROW_NUMBER()`; el DW v2 lo resuelve con identidad y MERGE por clave natural.
- Avance y producción provienen de planillas; el dataset 2022–2026 es sintético y así se informa.
- La app solo funciona sin conexión en pantallas abiertas antes con red en ese equipo, y solo para registrar vales;
  las operaciones que confirman saldos en el servidor (despacho, ingreso, conciliación, ajuste) no se registran sin
  conexión: la pantalla lo explica y la persona reintenta al volver la señal.
- El PDF es una imagen de la vista del reporte, paginada; una tabla larga puede cortarse entre páginas.
