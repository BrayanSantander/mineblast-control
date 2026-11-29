# Auditoría técnica ES3 · MineBlast Control

Fecha: 26-11-2026 · Rama `feat/v2-funcional` · línea base de esta auditoría: commit `a33b4d4` (modelo de datos v2).
Resultado: commits `27f4c6a`, `1bb688c` y el de documentación final (ver `git log`).

Clasificación usada: **Implementado y verificado** (con prueba ejecutada y evidencia), **Implementado, pendiente de
validación** (código listo; falta ejecutarlo en el entorno real), **Pendiente de integración externa** (depende de
AWS, Databricks o de la empresa), **Propuesto solo en documentación**.

## 1. Estado inicial (commit `a33b4d4`)

| Módulo | Estado inicial | Problema detectado | Prioridad |
|---|---|---|---|
| Autenticación, sesiones, 2.º factor | Implementado y verificado (U01–U17, PA01–PA02) | Sin prueba en navegador | — |
| Control de acceso (RBAC) | Implementado con defectos | El supervisor tenía los permisos de contar y de ajustar y podía **autorizar su propio conteo** | P0 |
| Trazabilidad del responsable | Implementado con defectos | El servidor aceptaba el «responsable» que enviaba la pantalla; el despacho enviaba el supervisor del vale o el texto fijo `USUARIO_PRUEBA` | P0 |
| Modo sin conexión | Implementado con defectos | Al **abrir o recargar la app sin señal**, la pantalla quedaba en el esqueleto de carga (la sesión no se resolvía sin red) | P0 |
| Vales | Parcialmente implementado | Los estados ANULADO y CERRADO existían en la base pero no había forma de llegar a ellos; la lista solo filtraba por texto | P1 |
| Despacho e inventario | Implementado y verificado (PA10–PA16) | Sin pruebas de concurrencia; el kárdex no mostraba la labor ni tenía filtros | P1 |
| Conciliación | Implementado y verificado (PA13–PA15) | Dependía del defecto P0 de autoaprobación | P0 |
| Panel analítico | Implementado con defectos | **No distinguía datos sintéticos de operacionales** aunque el DW guarda `tipo_dato` | P1 |
| Reporte PDF | Implementado con defectos | Declaraba un tipo de dato fijo (`PROTOTIPO_VALIDACION`); sin paginación ni pie; año y mes no enteros llegaban al SQL | P1 |
| Pipeline DW v1 | Implementado con defectos | Clasificaba todo lo de la app como `OPERACIONAL_MINEBLAST`, incluso datos de demostración | P1 |
| Administración de cuentas | Implementado | Pocas pruebas (solo PA03) | P1 |
| Auditoría | Implementado y verificado (PA23) | Etiquetas mal formadas para algunas acciones | P2 |
| Datos y guía de demostración | No implementado | — | P2 |
| Sincronización con Databricks | Verificado con simulador (PA19–PA20) | Sin prueba contra Databricks real | Externo |
| Docker y AWS | Preparado, no desplegado | — | Externo |

## 2. Hallazgos y correcciones

| ID | Sev. | Hallazgo | Corrección | Prueba |
|---|---|---|---|---|
| ES3-14 | P0 | Clave inicial fija y publicada (`mineblast123` en el README y en el código) para las cuatro cuentas de desarrollo, sin cambio obligatorio: cualquiera que leyera la documentación podía entrar a una instalación local o de demostración | Sin clave por defecto: `MINEBLAST_PASSWORD_INICIAL` (≥ 12) o una clave aleatoria por cuenta mostrada una vez; cambio obligatorio al primer ingreso; la clave del prototipo en bases existentes obliga a cambiarla (`CAMBIO_OBLIGADO`); la lista de cuentas en el acceso nunca se muestra en producción; los scripts de prueba y demo exigen la clave explícita | PA36, arranque con base nueva (`13_cuentas_iniciales.txt`), E01–E18 y ensayo con clave aleatoria |
| ES3-01 | P0 | Autoaprobación de ajustes por quien registró la conciliación | `app/api/conciliacion/ajustar`: 403 `SEPARACION_FUNCIONES`; la pantalla muestra «La autoriza otro supervisor» | PA26 (falla sin la corrección), PA29, E07 |
| ES3-02 | P0 | Responsable de despachos, movimientos, conciliaciones y ajustes falsificable desde la pantalla | El responsable es siempre la persona de la sesión; un nombre informado queda como nota en la observación (`lib/operacion.ts`, `responsableYObservacion`); los campos de pantalla pasan a solo lectura | PA33, E06 |
| ES3-03 | P0 | La app no abría sin señal | `lib/sesion.ts` recuerda en el equipo la última sesión confirmada (nombre, rol, permisos, vencimiento; **sin token**) y `AppShell` la usa solo si el servidor no responde y no ha vencido; se borra al cerrar sesión o si el servidor dice que no hay sesión. El service worker guarda también `/marca` | E08 (recarga real sin red) |
| ES3-04 | P1 | Estados ANULADO/CERRADO inalcanzables | `POST /api/vales/estado`: ANULAR (pendiente, con motivo, por quien lo pidió o un supervisor) y CERRAR (despachado, por el polvorín); un vale cerrado no admite devoluciones; botones con confirmación y filtro por estado | PA31, PA32, E10 |
| ES3-05 | P1 | Panel y PDF sin origen del dato | `lib/origen-datos.ts` y consulta por `tipo_dato` con los mismos filtros; aviso visible en el panel y bloque en el PDF con fuente y fecha | PA34, PA35, E12 |
| ES3-06 | P1 | Pipeline v1 marcaba todo como operacional | `tipo_dato` según `fuente_origen` (`SINTETICO_*` → `SINTETICO_DEMO`) | PA21 |
| ES3-07 | P1 | Sin pruebas de concurrencia ni de administración de cuentas | Pruebas de despachos simultáneos, competencia por saldo, ajustes simultáneos, alta con clave temporal y cambio obligatorio, escalamiento y desactivación | PA25, PA27–PA30 |
| ES3-08 | P2 | Kárdex sin labor ni filtros | Labor, nivel y sector en cada movimiento; filtros por tipo, texto y fechas | PA33, E06, E16 |
| ES3-09 | P2 | Reporte: año y mes con `Number.isFinite` | Solo enteros en rango | PA34 |
| ES3-10 | P2 | PDF sin paginación | Encabezado, pie y «Página i de n» en cada página | No verificable aquí (jsPDF no instalado): validar en el equipo A |
| ES3-11 | P2 | Etiquetas de auditoría | `lib/textos.ts` | E13 |
| ES3-13 | P2 | Operaciones que confirman saldo en el servidor (despacho, ingreso, conciliación, ajuste) mostraban el error técnico del navegador sin señal | Mensaje «Sin conexión: … no se registró. Inténtalo cuando vuelva la señal» (`mensajeDeError` en `lib/cola-offline.ts`) | E18 |
| ES3-15 | P3 | `npm run lint` en el equipo A: 40 errores y 6 advertencias (cargas iniciales con `setState` dentro de `useEffect`, `any` en rutas y pruebas, variables sin uso) | Carga inicial con `useAlMontar` (`lib/al-montar.ts`); tipo de movimiento derivado sin efecto; reloj y red leídos fuera del cuerpo del efecto; `FilaDW` en lugar de `any` en rutas; un alias `Json` documentado en las pruebas; el botón de conciliación usa el permiso. `npm run lint` en A el 27-11: 0 problemas | E01–E18, ensayo 8/8, tipos estrictos |
| ES3-16 | P3 | La política de contenido enviaba `upgrade-insecure-requests` también sobre http | Solo sobre HTTPS (`proxy.ts`) | E01–E18 con la versión compilada en A (27-11) |
| ES3-17 | P1 | Next.js 16.3.8 en el código: la actualización a 16.4.6 (D15, commits `ee46a13` y `fc912e4` del equipo A, 10-11) no estaba en la base del repositorio | En A (29-11): `next` y `eslint-config-next` 16.4.6 exactas, `npm audit fix` sin `--force` y `overrides.basic-ftp >= 6.2.4` | `npm audit`: 0 vulnerabilidades; lint, build, 17/17 y 36/36 en A (29-11) |
| ES3-18 | P2 | La sincronización informaba «Sin conexión» también cuando Databricks rechazaba la sentencia (token de solo lectura) | Estado `RECHAZADO` con mensaje propio (`app/api/sincronizacion/route.ts`, `app/vales/lista/page.tsx`) | Envío real en A (29-11); PA19 |
| ES3-19 | P3 | V02.6 (IT04) verificaba el grano por `vale_id`, que en el dataset sintético es el folio del vale | Grano por `(vale_id, explosivo_key)` | IT04 conforme (29-11) |
| ES3-20 | P2 | 18.268 nombres ficticios en `dw.fact_consumo_explosivos.firma_supervisor`, heredados del dataset sintético | `UPDATE … SET firma_supervisor = NULL` autorizado por el equipo (29-11) | IT05 conforme (29-11) |
| ES3-12 | — | Regresión introducida durante esta misma revisión (variable inexistente en la tabla de conciliación) | Detectada por el recorrido E2E antes de entregar y corregida; se agregó una verificación de nombres en las pantallas TSX | E07, `11_nombres_tsx.txt` |

## 3. Riesgos que se mantienen

| Riesgo | Impacto | Mitigación actual | Recomendación |
|---|---|---|---|
| La sincronización ejecuta la carga del DW v1 dentro de la misma petición (S2) | Con el warehouse en arranque en frío la respuesta puede tardar minutos | La cola conserva lo no enviado; el envío es idempotente | Ejecutar el pipeline como tarea del job diario |
| Claves del DW v1 calculadas con `MAX()+ROW_NUMBER()` (S3) | Cargas simultáneas podrían chocar | Una sola carga a la vez en el piloto | Usar el DW v2 (claves de identidad y MERGE por clave natural) |
| Límite de 300 solicitudes por minuto por IP | Varias tablets detrás de un mismo NAT comparten el límite | Cada pantalla hace pocas solicitudes (3 al abrir Nuevo vale, medido) | Ajustar `MINEBLAST_LIMITE_API` o usar AWS WAF |
| Datos en IndexedDB y sesión recordada sin cifrar | Quien tenga la tablet desbloqueada ve vales pendientes | Solo datos de vale y de rol; ningún token ni clave | Bloqueo de pantalla de la tablet (política de la empresa) |
| Sin `next build`, ESLint ni tipos completos en este entorno | Un error de tipos podría aparecer recién en el build | Compilación de las 12 pantallas con esbuild, verificación de nombres y tipos del servidor | Ejecutar `npm run build` antes de la demo |

## 4. Diferencias con el informe final

| Tema | Informe | Código al cierre de esta auditoría |
|---|---|---|
| Despliegue | AWS (ECS Fargate, RDS, Secrets Manager, CloudWatch) | Plantillas, guía y scripts listos; **no desplegado** |
| Databricks | IT01–IT12 e IO01–IO10 | Scripts listos (`prueba:dw`, `prueba:io`); **no ejecutados** contra Databricks real en esta revisión |
| Estados del vale | Pendiente, despachado, cerrado, anulado | Ahora los cuatro son alcanzables con reglas explícitas |
| Origen del dato | Dataset 2022–2026 sintético | El panel y el PDF lo informan explícitamente desde el DW |
| SLA | Propuestos, acta pendiente de firma | Sin cambios: el acta sigue pendiente de firma |

## 5. Estado final por módulo

| Módulo | Estado final | Evidencia |
|---|---|---|
| Autenticación, sesiones, 2.º factor, contraseñas | Implementado y verificado | U01–U17, PA01–PA02, PA25, E01, E17 |
| RBAC en el servidor y separación de funciones | Implementado y verificado | PA03, PA25–PA26, PA31–PA32, E03, E14 |
| Vales (registro, idempotencia, anulación, cierre, filtros) | Implementado y verificado | PA07–PA09, PA31–PA32, E05, E09, E10 |
| Despacho, inventario, devolución, kárdex trazable | Implementado y verificado | PA10–PA12, PA16–PA17, PA27–PA28, PA33, E04, E06 |
| Conciliación y ajuste autorizado | Implementado y verificado | PA13–PA15, PA26, PA29, E07 |
| Auditoría encadenada | Implementado y verificado | PA23, E13 |
| Modo sin conexión (cola, reenvío, apertura sin señal) | Implementado y verificado en Chrome con el arnés | E08, E09, PA08, PA19 |
| Sincronización con Databricks | Implementado, pendiente de validación externa | PA19–PA20 (simulador); `prueba:dw`, `prueba:io` |
| DW v2 (carga e integridad) | Implementado, verificado sobre PostgreSQL; pendiente en Databricks | 06_carga_dw_v2_postgres.txt (18/18) |
| Panel analítico con origen del dato | Implementado; aviso verificado; cifras pendientes de Databricks real | PA34–PA35, E12 |
| Reporte PDF | Implementado, pendiente de validación (jsPDF no disponible aquí) | PA34 (datos del reporte) |
| Administración de cuentas | Implementado y verificado | PA25, PA30, E14 |
| Datos y guía de demostración | Implementado y verificado | 09_datos_demo.txt, 10_ensayo_demo (8/8) |
| Despliegue AWS | Pendiente de integración externa | `docs/DESPLIEGUE_AWS.md`, `docs/GUIA_PUESTA_EN_MARCHA.md` |
| Medición de SLA en producción y acta firmada | Pendiente (empresa y producción) | Procedimiento en el informe y `docs/GUIA_PUESTA_EN_MARCHA.md` §7 |
