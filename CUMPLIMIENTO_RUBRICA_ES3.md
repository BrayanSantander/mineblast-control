# Cumplimiento de la rúbrica ES3 · MineBlast Control

Estados: **Cumplido y probado** (prueba ejecutada con evidencia) · **Implementado, pendiente de validación** (falta
ejecutarlo en el entorno real) · **Pendiente externo** (depende de AWS, Databricks o la empresa). Las pruebas citadas
están en `REPORTE_PRUEBAS_ES3.md`; el recorrido de la demostración, en `DEMO_ES3_MINEBLAST.md`.

## 3.1.1.1 · Las plataformas seleccionadas satisfacen las necesidades del negocio (9 pts)

| Requisito | Funcionalidad | Evidencia | Prueba | Estado | Riesgo pendiente |
|---|---|---|---|---|---|
| Operar con conectividad intermitente en interior mina | PWA con service worker y cola en IndexedDB; la app abre sin señal con la última sesión vigente | `public/sw.js`, `lib/cola-offline.ts`, `lib/sesion.ts` | E08, E09, PA08, PA19 | Cumplido y probado (Chrome, entorno C) | Repetir E08 en una tablet real |
| Roles reales de la faena con separación de funciones | 4 roles; jefe no despacha, polvorín no autoriza ajustes, supervisor no autoriza su propio conteo, administrador sin acceso a explosivos | `lib/usuarios.ts`, `lib/autorizacion.ts` | PA03, PA25, PA26, E02, E03, E14 | Cumplido y probado | — |
| Uso en tablet y computador | Diseño responsive | Capturas E16 | E16 | Cumplido y probado | — |
| Base central y analítica en la nube | RDS PostgreSQL + Databricks en AWS | `docs/DESPLIEGUE_AWS.md`, `databricks/` | PA03 (PostgreSQL), 06 DW v2 | Implementado; despliegue **pendiente externo** | Desplegar y ejecutar IO01–IO10 |

## 3.1.1.2 · Las tecnologías implementadas se complementan (12 pts)

| Requisito | Funcionalidad | Evidencia | Prueba | Estado | Riesgo pendiente |
|---|---|---|---|---|---|
| Flujo pantalla → API → base | Next.js (pantallas y Route Handlers) sobre SQLite o PostgreSQL con el mismo SQL | `lib/db.ts`, `lib/esquema.ts` | PA01–PA35 en ambos motores; E01–E18 | Cumplido y probado | `npm run build` en A |
| Base → cola → Databricks | Cola de envío y MERGE parametrizado e idempotente a `mineblast.operacional` | `app/api/sincronizacion/route.ts` | PA19, PA20, E11 | Implementado; verificado con simulador | **IT01–IT12 contra Databricks real** |
| Databricks → DW dimensional → panel y PDF | Pipeline v1 (tableros) y carga v2 (`04_carga_dw_v2.sql`) | `lib/pipeline-dw.ts`, `databricks/04_carga_dw_v2.sql` | 06 (18/18 sobre PostgreSQL), PA21, PA34 | Implementado; v2 verificado sobre PostgreSQL | Ejecutar en Databricks |
| Panel y reporte coherentes con su fuente | Misma consulta de origen y mismos filtros; aviso de fuente y fecha | `lib/origen-datos.ts` | PA34, PA35, E12 | Cumplido y probado (datos simulados) | Cifras reales dependen de Databricks |

## 3.1.1.3 · Los procesos principales solucionan la problemática (12 pts)

| Requisito | Funcionalidad | Evidencia | Prueba | Estado | Riesgo pendiente |
|---|---|---|---|---|---|
| Solicitud (vale) con folio único y validaciones | Vale con líneas, catálogo, unidad fijada, lote verificado, folio no repetido, idempotencia | `app/api/vales` | PA07–PA09, E05 | Cumplido y probado | — |
| Ciclo de vida del vale | Pendiente → despachado → cerrado; pendiente → anulado con motivo | `app/api/vales/estado` | PA31, PA32, E10 | Cumplido y probado | — |
| Despacho sin doble descuento ni saldo negativo | Transacción, bloqueo, verificación de saldo por línea | `app/api/despachos` | PA10, PA11, PA27, PA28, E06 | Cumplido y probado | — |
| Trazabilidad: qué, de qué lote, quién, cuándo, a qué labor | Kárdex con responsable de la sesión y labor | `lib/operacion.ts` | PA33, E06 | Cumplido y probado | — |
| Conciliación y ajuste autorizado | Diferencia = físico − registrado; ajuste único, por otro usuario, con stock vigente | `app/api/conciliacion` | PA13–PA15, PA26, PA29, E07 | Cumplido y probado | — |
| Reportabilidad | Panel con filtros, reporte mensual PDF con origen, auditoría exportable | `app/page.tsx`, `app/reportes` | PA34, E12, E13 | Implementado; PDF **pendiente de validación** en A | Revisar el PDF generado |

## 3.1.2.4 · Innovación aplicada (9 pts)

| Requisito | Funcionalidad | Evidencia | Prueba | Estado | Riesgo pendiente |
|---|---|---|---|---|---|
| Offline-First con integridad | UUID desde la tablet, reenvío sin duplicados, rechazos marcados, apertura sin señal | `lib/cola-offline.ts` | E08, E09, PA08 | Cumplido y probado | — |
| Auditoría inalterable | Cadena SHA-256 sellada por disparador; borrado rechazado | `lib/auditoria.ts`, `lib/esquema.ts` | PA23, E13 | Cumplido y probado | — |
| Modelo operacional normalizado ligado al DW | `vale_detalle (vale_id, nro_linea)` → `fact_consumo_explosivos` con la misma línea | `lib/esquema.ts`, `databricks/01_crear_dw_v2.sql` | PA07, 06 (DW05–DW09) | Implementado; verificado sobre PostgreSQL | Carga en Databricks |
| Análisis dimensional (Kimball) | 4 hechos, 6 dimensiones, SCD 2 de precio | `databricks/` | 06 (DW15–DW17) | Implementado; verificado sobre PostgreSQL | — |

## 3.1.2.5 · Sustentabilidad y razonabilidad (9 pts)

| Dimensión | Evidencia | Prueba | Estado | Riesgo pendiente |
|---|---|---|---|---|
| Técnica | Arquitectura documentada y coherente (`docs/ARQUITECTURA.md`); un solo destino de despliegue (AWS) | — | Cumplido | — |
| Operativa | Datos de demostración marcados como sintéticos; guía de puesta en marcha; contingencias | 09, 10; `DEMO_ES3_MINEBLAST.md` | Cumplido y probado | — |
| Seguridad y menor privilegio | Usuario `mineblast_app` sin DELETE en el kárdex; permisos Unity Catalog mínimos | 05 (35/35 con `mineblast_app`) | Cumplido y probado | — |
| Legal | El sistema apoya el registro; **no sustituye** libros ni autorizaciones; distinción entre obligaciones y estándares (`docs/SEGURIDAD.md` §7) | — | Documentado; sin declaración de cumplimiento legal ni certificación | Revisión de la empresa |
| Económica | Costos anuales de operación (informe, tabla de costos) | — | Documentado | Validar con la cuenta AWS real |
| Ambiental | Reemplaza vales y planillas en papel por registros digitales | — | Cualitativo | Sin medición cuantitativa |

## 3.1.2.6 · Estabilidad, rendimiento y diseño (9 pts)

| Requisito | Evidencia | Prueba | Estado | Riesgo pendiente |
|---|---|---|---|---|
| Ejecución sin errores | 0 errores de JavaScript en 12 pantallas recorridas | E15, 10 (ensayo 8/8) | Cumplido y probado | — |
| Concurrencia controlada | Despachos y ajustes simultáneos sin doble efecto | PA27–PA29 (SQLite y PostgreSQL) | Cumplido y probado | — |
| Manejo de errores comprensible | Mensajes de negocio (stock insuficiente, inventario cambiado, vale cerrado) | PA11, PA14, PA32, capturas | Cumplido y probado | — |
| Interfaz usable y accesible | Etiquetas en campos, confirmaciones en operaciones críticas, teclado, tablet | E16, E17 | Cumplido y probado | — |
| Rendimiento | 3 solicitudes al abrir Nuevo vale; p95 del panel se mide con IT12/IO08 | — | **Pendiente** la medición con Databricks real | Ejecutar IT12 e IO08 |
| Compilación | 12 pantallas compilan; tipos del servidor sin errores | 07, 11, 12 | Implementado, pendiente de `npm run build` en A | Ejecutar antes de la demo |

## Resumen

| Criterio | Puntos | Estado general |
|---|---|---|
| 3.1.1.1 | 9 | Cumplido y probado; despliegue AWS pendiente externo |
| 3.1.1.2 | 12 | Cumplido hasta la cola de envío; Databricks real pendiente externo |
| 3.1.1.3 | 12 | Cumplido y probado; PDF por validar en A |
| 3.1.2.4 | 9 | Cumplido y probado |
| 3.1.2.5 | 9 | Documentado y probado en lo técnico; legal y económico documentados, sin certificación |
| 3.1.2.6 | 9 | Cumplido y probado; medición de rendimiento con Databricks pendiente |

Esta matriz no anticipa una calificación: muestra qué está demostrado con evidencia y qué depende todavía de
infraestructura, de Databricks o de la empresa.
