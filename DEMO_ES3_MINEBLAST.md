# Demostración ES3 · MineBlast Control (8 minutos)

Guía para presentar el sistema ante la comisión. Todo lo que se muestra es **funcionalidad real** sobre **datos
sintéticos de demostración**, marcados como tales en la base (`fuente_origen = SINTETICO_DEMO`), en el panel y en el
reporte. No se presentan como operación real de Mina Tránsito.

> **Claves:** no hay una clave fija ni publicada. `npm run demo:datos` genera una clave aleatoria para las cuentas de
> demostración y la muestra **una sola vez**; anótela en papel, no la proyecte ni la deje en la presentación. Deje
> apagada la lista de usuarios de prueba (`NEXT_PUBLIC_MINEBLAST_CUENTAS_DEMO`).

---

## 1. Preparación (el día anterior)

| Paso | Comando o acción | Verificación |
|---|---|---|
| 1 | `npm ci` y `npm run build` | Compila sin errores |
| 2 | `npm run prueba:unitarias` y `npm run prueba:api` | 17/17 y 36/36 aprobadas (guarde la salida) |
| 3 | `npm run demo:datos` | Crea `data-demo/` con 7 vales, 21 movimientos y 3 conciliaciones sintéticos, y muestra la clave de las cuentas (anótela) |
| 4 | Iniciar **la versión compilada** (el modo sin conexión no funciona con `npm run dev`): `npm run build` y luego, en PowerShell, `$env:MINEBLAST_DATA_DIR="data-demo"; $env:MINEBLAST_PERMITIR_SQLITE="1"; $env:MINEBLAST_FORZAR_HTTPS="0"; $env:MINEBLAST_COOKIE_INSEGURA="1"; npm run start` (puesto local por http con SQLite; en producción real nada de esto se usa). Supervisor y administrador deben activar el segundo factor con una app autenticadora en su primer ingreso | http://localhost:3000 abre el acceso |
| 5 | Databricks: `.env.local` con `DATABRICKS_SERVER_HOSTNAME`, `DATABRICKS_HTTP_PATH` y credencial; scripts `databricks/03_operacional_v2.sql` ejecutado | `/api/analytics/estado` responde `disponible: true` |
| 6 | Encender el SQL Warehouse 10 minutos antes (arranque en frío de hasta 3 min) | Panel ejecutivo muestra cifras |
| 7 | Abrir una vez, **con red**, Nuevo vale e Inventario con cada cuenta | El service worker guarda las pantallas para el modo sin conexión |
| 8 | (Opcional) `npm install --no-save puppeteer` y `npm run prueba:e2e -- --clave <clave>` con la app corriendo sobre una base nueva | 18/18 aprobadas; capturas en `scripts/pruebas-e2e/resultados/` |

Tenga abiertos de antemano, en pestañas: la app (cuatro ventanas de incógnito o perfiles, una por rol), el
**Catalog Explorer** de Databricks en `mineblast.operacional.vales` y la carpeta de evidencias de pruebas.

### Usuarios de prueba

| Usuario | Rol | Qué muestra en la demo |
|---|---|---|
| `jefeturno` | Jefe de turno | Registra vales; trabaja sin conexión; no ve auditoría ni administración |
| `polvorin` | Encargado de polvorín | Inventario por lote, despacho, devolución, conteo físico |
| `supervisor` | Supervisor de operaciones | Autoriza ajustes, panel analítico, reporte, auditoría |
| `admin` | Administrador | Gestiona cuentas; **no** opera explosivos (403 en inventario) |

### Datos sintéticos que deja `npm run demo:datos`

- Lotes `EMU-2611-A` (EMULNOR 3000, 1.500 kg), `AMX-2611-B` (AMEX, 2.000 kg), `PEN-2611-C` (booster, 400 un) y
  `DNE-2611-D` (detonadores, 600 un), con proveedor y guía.
- Vales `DEMO-0101` a `DEMO-0107` en cuatro labores (GAL-120, GAL-122, RAMPA 3, XC-14): cinco despachados (uno con
  devolución y **cerrado**), uno **anulado** con motivo y **`DEMO-0107` pendiente** para despacharlo en vivo.
- Una conciliación ajustada, una sin diferencia y **una de AMEX (`AMX-2611-B`) con diferencia de −5 kg pendiente**
  para autorizarla en vivo. No despache AMEX antes de autorizarla (vea la nota del segmento).

---

## 2. Recorrido (8 minutos)

| Tiempo | Segmento | Acciones exactas | Resultado esperado | Criterio |
|---|---|---|---|---|
| 0:00–0:40 | **Contexto y acceso por rol** | Abrir la app. Ingresar como `jefeturno`. Mostrar el menú (solo Vales e Inventario). En la barra: «En línea». | Aterriza en Nuevo vale; el menú cambia según el rol | 3.1.1.1 |
| 0:40–1:40 | **Registrar un vale** | Nuevo vale: N.º `DEMO-0201`, turno Día, sector Sector Norte, labor GAL-120, nivel N-480. Producto: EMULNOR 3000 (la unidad **KG se fija sola**), 150, lote `EMU-2611-A`. Guardar. | «Vale DEMO-0201 guardado correctamente» | 3.1.1.3 |
| 1:40–2:40 | **Despacho y trazabilidad** | Ventana `polvorin` → Vales → **Despachar** `DEMO-0201` (confirma el diálogo). Inventario: el saldo de `EMU-2611-A` bajó 150 kg. Kárdex: filtrar por `EMU-2611-A`. | Despacho registrado por *Encargado Polvorín Demo* con fecha, lote y **labor GAL-120 · N-480** | 3.1.1.3 · 3.1.2.4 |
| 2:40–3:30 | **Conciliación con autorización** | Ventana `supervisor` → Conciliación: la fila AMEX `AMX-2611-B` con diferencia −5 kg → **Generar ajuste**. | Estado «Ajustada»; el saldo queda igual al conteo físico. Explicar: quien cuenta no autoriza su propio ajuste (separación de funciones), y si el saldo cambia entre el conteo y la autorización el sistema exige contar de nuevo | 3.1.1.3 |
| 3:30–4:50 | **Operación sin Internet** | Ventana `jefeturno` en Nuevo vale. Cortar la red (DevTools → Network → *Offline*, o desconectar el Wi-Fi). La barra cambia a «Sin conexión · registro local». Registrar `DEMO-0202` (AMEX, 80, `AMX-2611-B`). Volver a conectar. | «Quedó guardado en esta tablet»; al reconectar se envía solo y aparece **una sola vez** en Vales | 3.1.2.4 · 3.1.2.6 |
| 4:50–5:50 | **Integración con Databricks** | Vales → **Enviar a la central**. Mostrar el resultado (estado OK). En Databricks: `SELECT numero_vale, fuente_origen, fecha_ingesta FROM mineblast.operacional.vales ORDER BY fecha_ingesta DESC LIMIT 5`. | Los vales llegan con `fuente_origen = SINTETICO_DEMO` (MERGE por UUID, idempotente) | 3.1.1.2 |
| 5:50–6:50 | **Panel y reporte** | `supervisor` → Panel ejecutivo: filtros de año, mes, sector, labor y turno; leer el **aviso de origen del dato**. Reportes → generar el PDF del mes. | Indicadores con unidades y CLP; el aviso y el PDF dicen si los datos son sintéticos u operacionales | 3.1.1.2 · 3.1.2.5 |
| 6:50–7:40 | **Auditoría y seguridad** | `supervisor` → Auditoría → **Verificar integridad**. Mostrar los eventos del recorrido (registro, despacho, ajuste, anulación). En la ventana `admin`: Usuarios y roles. | «Cadena íntegra»; el administrador ve cuentas pero recibe 403 al consultar inventario | 3.1.2.6 · 3.1.2.5 |
| 7:40–8:00 | **Cierre con evidencia** | Mostrar `REPORTE_PRUEBAS_ES3.md` (pruebas automatizadas y E2E) y `CUMPLIMIENTO_RUBRICA_ES3.md`. | Resultados reproducibles con sus comandos | 3.1.2.6 |

Si sobra tiempo: anular un vale pendiente (botón **Anular**, pide motivo) o cerrar uno despachado (**Cerrar**: ya no
admite devoluciones).

---

## 3. Evidencia asociada a cada criterio

| Criterio | Qué se ve en la demo | Evidencia reproducible |
|---|---|---|
| 3.1.1.1 Plataformas y necesidades del negocio | Roles de faena, tablet sin señal, trazabilidad por lote | E02, E16 (tablet), E08 (sin conexión) |
| 3.1.1.2 Tecnologías complementarias | Pantalla → API → base → cola → Databricks → panel | PA19, PA20, PA34; IT01–IT12 (`npm run prueba:dw`) |
| 3.1.1.3 Procesos que resuelven la problemática | Vale, despacho, devolución, conciliación, ajuste, reporte | PA07–PA16, PA31–PA33; E04–E07, E10 |
| 3.1.2.4 Innovación | Offline-First con idempotencia, kárdex trazable, auditoría encadenada, DW dimensional | E08–E09, PA08, PA23; `databricks/04_carga_dw_v2.sql` |
| 3.1.2.5 Sustentabilidad | Mínimo privilegio, origen del dato, costos, documentación | PA03, PA25–PA26, PA30, PA34–PA35; `docs/` |
| 3.1.2.6 Estabilidad, rendimiento y diseño | Sin errores, concurrencia controlada, interfaz usable | PA27–PA29, E15–E17 |

---

## 4. Plan de contingencia

| Falla durante la demo | Qué hacer | Respaldo |
|---|---|---|
| Databricks no responde o el warehouse está en arranque | El panel muestra «Los indicadores no están disponibles»: explicar que la operación sigue y los registros quedan en la cola. Mostrar el envío con estado **SIN_CONEXION** y los pendientes intactos | PA19 (sin conexión) y PA20 (envío con parámetros); resultados de `npm run prueba:dw` de un ensayo previo |
| No hay red en la sala | Toda la operación funciona en local (SQLite); se omite el segmento Databricks | Capturas del ensayo (E11, E12) |
| El modo sin conexión no responde | Verificar que la pantalla se abrió antes con red. Si persiste, mostrar las capturas E08a–E08c | `scripts/pruebas-e2e/resultados/<fecha>/` |
| Un número de vale ya existe | Usar `DEMO-0203`, `DEMO-0204`… (el sistema rechaza folios repetidos: también es una validación que se puede mostrar) | — |
| Falla el PDF | Mostrar el reporte en pantalla; explicar que el PDF se genera en el navegador | Captura de un PDF generado en el ensayo |
| Se cae la aplicación | Repetir el paso 4 con `npm run start` (los datos persisten en `data-demo/`) | Copia de `data-demo/` hecha tras el ensayo |

Para repetir la demo desde cero: borrar la carpeta `data-demo/` y volver a ejecutar `npm run demo:datos`.

Si sincronizó datos de demostración a Databricks y quiere retirarlos después, puede borrarlos de la capa espejo
filtrando por su marca (`fuente_origen = 'SINTETICO_DEMO'`). Es una operación destructiva: ejecútela usted, revisando
antes el `SELECT` equivalente.
