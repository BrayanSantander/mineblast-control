# Reporte de pruebas ES3 · MineBlast Control

Fecha de ejecución: 26-11-2026. Código: rama `feat/v2-funcional` (commits hasta la documentación final).
Las salidas completas están en el paquete de evidencias (`evidencia/`), con el mismo número que cada fila.

## 1. Entornos

| Entorno | Descripción | Qué se puede ejecutar |
|---|---|---|
| **A** | Equipo del estudiante (Windows, Node 22, `npm ci` con las dependencias reales) | Todo: `npm run build`, `tsc`, `lint`, todas las suites, la app real y el navegador |
| **C** | Entorno de verificación independiente: Linux, Node 22.23, PostgreSQL 16, Google Chrome 153, **sin acceso a npm** | Route Handlers reales con sustitutos de `next/server`, `better-sqlite3` (sobre `node:sqlite`), `pg` y del conector de Databricks (modo simulado de la app). Pantallas reales compiladas con esbuild y Tailwind 4 en un arnés que aplica `proxy.ts` y sirve el service worker. Sin Next.js, Recharts, jsPDF, html2canvas ni lucide (íconos reemplazados por círculos) |

Ningún resultado de esta tabla proviene de Databricks real ni de AWS.

## 2. Resumen

| N.º | Suite | Comando | Pruebas | Aprobadas | Fallidas | Bloqueadas | Entorno |
|---|---|---|---|---|---|---|---|
| 01 | Unitarias (seguridad, límites, traducción SQL) | `npm run prueba:unitarias` | 17 | 17 | 0 | 0 | C |
| 02 | API sobre SQLite | `npm run prueba:api` | 36 | 36 | 0 | 0 | C |
| 03 | API sobre PostgreSQL 16 | `DATABASE_URL=… MINEBLAST_PRUEBAS_BD_DESECHABLE=1 npm run prueba:api` | 36 | 36 | 0 | 0 | C |
| 04 | Migración de una base v11 real → v2 → PostgreSQL | `npm run db:migrar -- base_v11.db` | 21 tablas | 21 | 0 | 0 | C |
| 05 | API sobre la base migrada con el usuario de mínimo privilegio (`mineblast_app`, `MINEBLAST_OMITIR_DDL=1`) | ídem 03 | 35 | 35 | 0 | 0 | C (sobre 1bb688c; PA36 no se repitió en este entorno) |
| 06 | Carga del DW v2 sobre PostgreSQL con los envíos reales de la app | `python3 scripts/pruebas-dw-v2/probar_carga_postgres.py` | 18 | 18 | 0 | 0 | C |
| 07 | Compilación de las 12 pantallas | arnés (esbuild + Tailwind 4) | 12 | 12 | 0 | 0 | C |
| 08 | Recorrido E2E en Chrome, por rol, con prueba sin conexión real | `npm run prueba:e2e` | 18 | 18 | 0 | 0 | C (arnés) |
| 09 | Sembrado de datos de demostración | `npm run demo:datos` | 1 | 1 | 0 | 0 | C |
| 10 | Ensayo automático de la demostración | `node scripts/demo/ensayo.mjs` | 8 segmentos | 8 | 0 | 0 | C (arnés) |
| 11 | Nombres inexistentes en pantallas TSX | `tsc` con declaraciones mínimas | 23 archivos | 0 errores | — | — | C |
| 12 | Tipos del servidor (`strict`) | `tsc` sobre lib y rutas | 21 archivos | 0 errores propios | — | — | C (4 avisos de los sustitutos) |
| — | Integración con Databricks IT01–IT12 | `npm run prueba:dw` | 12 | — | — | **12** | Requiere credenciales y warehouse |
| — | Interoperabilidad AWS ↔ Databricks IO01–IO10 | `npm run prueba:io` | 10 | — | — | **10** | Requiere el despliegue en AWS |
| — | Build, tipos completos y ESLint | `npm run build`, `npx tsc --noEmit`, `npm run lint` | 3 | — | — | **3** | Solo en A |

Las 17 unitarias, las 36 de API y las 18 E2E no se cuentan dos veces: cada suite verifica una capa distinta (funciones,
rutas HTTP, pantallas en el navegador). El arnés P01–P43 de la versión v11 no se volvió a ejecutar y no se suma aquí.

## 3. Detalle por tipo de prueba

### Funcionales y de negocio (API, PA)

| ID | Objetivo | Resultado |
|---|---|---|
| PA01–PA02 | Inicio de sesión (clave incorrecta 401, correcta con cookie); sin sesión → 401 | Conforme |
| PA03 | 403 a quien no tiene el permiso (despacho, vale, ajuste, administración) | Conforme |
| PA04–PA06 | Ingreso de lote con proveedor; catálogo (unidad y explosivo); despacho y ajuste no manuales | Conforme |
| PA07–PA09 | Vale con dos líneas `(vale_id, nro_linea)`; idempotencia por UUID; entradas inválidas sin escrituras parciales | Conforme |
| PA10–PA12 | Despacho por línea; stock insuficiente sin cambios parciales; devolución limitada a lo despachado | Conforme |
| PA13–PA15 | Conciliación con diferencia y ajuste; ajuste rechazado si el stock cambió; sin diferencia no se ajusta | Conforme |
| PA16–PA17 | Saldo = entradas − salidas; cada movimiento con documento de origen (la base rechaza uno sin línea) | Conforme |
| PA18 | `__proto__` y textos excesivos → 400 | Conforme |
| PA19–PA20 | Envío sin conexión (SIN_CONEXION, registros pendientes); MERGE con parámetros, idempotente | Conforme (simulador) |
| PA21–PA22 | D13 sin responsable en el DW y clasificación del origen; D19 IP desde el balanceador | Conforme |
| PA23–PA24 | Cadena de auditoría íntegra y borrado rechazado; todo queda en la cola de envío | Conforme |
| PA25 | Alta con clave temporal, cambio obligatorio, escalamiento rechazado | Conforme |
| PA26 | Quien cuenta no autoriza su ajuste | Conforme (falla sin la corrección ES3-01) |
| PA27–PA29 | **Concurrencia**: dos despachos del mismo vale; dos vales por el mismo saldo; dos aprobaciones del mismo ajuste | Conforme en SQLite y PostgreSQL |
| PA30 | Desactivar una cuenta cierra sus sesiones | Conforme |
| PA31–PA32 | Anular (pendiente, con motivo, dueño o supervisor) y cerrar (despachado, sin devoluciones después) | Conforme |
| PA33 | Responsable = persona de la sesión; trazabilidad completa del despacho (explosivo, lote, quién, cuándo, labor) | Conforme |
| PA34–PA35 | Origen del dato en panel y reporte; año y mes no enteros no llegan al SQL; clasificación | Conforme (simulador) |
| PA36 | Una cuenta con la clave pública del prototipo solo sirve para fijar una nueva; queda `CAMBIO_OBLIGADO` en la auditoría y no puede reutilizarla | Conforme |

### Navegador (E2E, entorno C con el arnés)

| ID | Objetivo | Resultado |
|---|---|---|
| E01 | Clave incorrecta: no ingresa y explica el error | Conforme |
| E02–E03 | Menú por rol; el jefe recibe 403 en administración y auditoría | Conforme |
| E04 | Ingreso de lote; la unidad la fija el catálogo | Conforme |
| E05–E06 | Registro de vale y despacho con confirmación; kárdex con responsable y labor | Conforme |
| E07 | Conciliación con diferencia y ajuste del supervisor | Conforme |
| E08 | **Sin conexión real** (modo offline de Chrome): guarda en la tablet, sobrevive a recargar sin red, al reconectar llega una sola vez | Conforme |
| E09 | Reenvío del mismo UUID no duplica | Conforme |
| E10 | Anulación con motivo desde la lista | Conforme |
| E11 | Envío a la central coherente con los pendientes | Conforme (Databricks simulado) |
| E12 | Panel con aviso de origen o de indisponibilidad | Conforme |
| E13 | Auditoría con los eventos del recorrido y cadena íntegra | Conforme |
| E14 | Administrador sin privilegios sobre explosivos | Conforme |
| E15 | 0 errores de JavaScript en las pantallas recorridas | Conforme |
| E16 | Tablet vertical 800×1280 sin desborde horizontal | Conforme |
| E17 | Ingreso solo con teclado | Conforme |
| E18 | Despacho sin señal: no se registra, la pantalla dice «Sin conexión…» y el vale sigue PENDIENTE | Conforme |

### Seguridad cubierta

Accesos no autorizados (PA02, PA03, E03, E14), escalamiento de privilegios (PA25), sesiones cerradas o vencidas
(PA30, `requerirSesion`), intentos fallidos y bloqueo (U-pruebas y E01), CSRF por origen (`proxy.ts`, aplicado por el
arnés en E01–E18), entradas inválidas (PA18), SQL parametrizado hacia la base y hacia Databricks (PA20, PA34).

### No cubierto o pendiente

- **Rendimiento con volumen**: no se ejecutó una prueba de estrés en esta revisión (la de la v11 no está en el
  repositorio). Medido: 3 solicitudes a la API al abrir Nuevo vale; ensayo completo de la demo en menos de 1 minuto
  de ejecución automática.
- **Gráficos y PDF en el navegador**: Recharts y jsPDF no están instalados en C; se validan en A.
- **Databricks y AWS reales**: IT01–IT12 e IO01–IO10 quedan bloqueados hasta contar con credenciales y despliegue.

## 4. Cómo reproducir en el equipo A

```bash
npm ci
npm run build && npx tsc --noEmit && npm run lint
npm run prueba:unitarias
npm run prueba:api
# E2E: 1) crear las cuentas de prueba en una base nueva (una vez, en desarrollo)
MINEBLAST_DATA_DIR=data-e2e MINEBLAST_PASSWORD_INICIAL=<clave> MINEBLAST_CUENTAS_PRUEBA=1 npm run dev   # abrir / y detener
#      2) correr la versión compilada sobre esa base (el service worker no opera en `next dev`)
npm run build && MINEBLAST_DATA_DIR=data-e2e MINEBLAST_PERMITIR_SQLITE=1 MINEBLAST_FORZAR_HTTPS=0 MINEBLAST_COOKIE_INSEGURA=1 MINEBLAST_MFA_OBLIGATORIO=0 npm run start
#      (en producción el simulador de Databricks no opera: E11/E12 verifican el aviso de indisponibilidad)
npm install --no-save puppeteer && npm run prueba:e2e -- --clave <clave>
# Demostración
npm run demo:datos && npm run build && MINEBLAST_DATA_DIR=data-demo MINEBLAST_PERMITIR_SQLITE=1 MINEBLAST_FORZAR_HTTPS=0 MINEBLAST_COOKIE_INSEGURA=1 npm run start
node scripts/demo/ensayo.mjs --clave <clave mostrada por demo:datos>
```

Registre en el informe solo los resultados que obtenga con estos comandos; las cifras de esta página corresponden al
entorno C.


## Actualización del 29-11-2026 (equipo A)

| Suite | Resultado | Notas |
|---|---|---|
| `npm audit` (producción y desarrollo) | 0 vulnerabilidades | Next.js 16.4.6, `npm audit fix`, override de basic-ftp (D35) |
| lint y build | Sin problemas; Next.js 16.4.6 | |
| Unitarias / API | 17/17 · 36/36 | |
| E2E (versión compilada) | 18/18 | |
| Databricks `npm run prueba:dw` (IT01–IT12) | **12/12** (1.ª ejecución 8/12) | IT03: faltaba ejecutar `04_carga_dw_v2.sql`; IT04: control de grano corregido (D37); IT05: firmas ficticias anonimizadas con autorización (D38); IT12: panel p95 5,79 s → 4,58 s con el warehouse encendido |
| `04_carga_dw_v2.sql` | Controles 0/0/0; 16 filas de consumo y 4 de conciliación | |

Pendiente: IO01–IO10 y la verificación del despliegue en AWS (fase F5).
