# Piloto de 7 días · MineBlast Control en Mina Tránsito

**Período:** lunes 2 al domingo 8 de noviembre de 2026.
**Regla principal:** el libro y los vales en papel siguen siendo el registro oficial. El sistema funciona **en paralelo** y no reemplaza firmas, autorizaciones ni registros exigidos por la Ley 17.798 y su reglamento.

## Qué se mide

| ID | Indicador | Meta | De dónde sale |
|---|---|---|---|
| K01 | Trazabilidad de origen | 100 % | `npm run piloto:kpi` |
| K02 | Completitud de campos críticos | ≥ 95 % | `npm run piloto:kpi` |
| K03 | Integridad del modelo en el DW | 0 problemas | `npm run prueba:dw` (IT04) |
| K04 | Duplicados por reintentos | 0 | `npm run piloto:kpi` |
| K05 / K06 | Conciliación sin diferencia y diferencia absoluta | Línea base | `npm run piloto:kpi` |
| K07 | Tiempo de respuesta p95 del panel y reporte | ≤ 5 s | `npm run prueba:dw` (IT12) |
| K08 | Tareas completadas sin ayuda | ≥ 80 % | Planilla, hoja Usabilidad |
| K09 | Mediana solicitud → despacho | Línea base | `npm run piloto:kpi` |
| K10 / K11 | Envío a la central y demora p95 | 100 % / ≤ 24 h | `npm run piloto:kpi` |
| K12 | Coincidencia papel–sistema | ≥ 98 % | Planilla, hoja Registro diario |
| K13 | Reducción del tiempo de registro | Línea base | Planilla, hoja Tiempos |
| K14 | Satisfacción | ≥ 4,0 / 5 | Planilla, hoja Encuesta |
| SLA | Disponibilidad ≥ 95 %, RTO ≤ 60 min, 0 pérdidas | — | Monitor, hojas Simulacro e Incidentes |

## Día 1: instalación (lunes 2)

1. En el equipo del polvorín: instalar Node 20+, copiar el proyecto, ejecutar `npm install` y crear `.env.local` con `DATABRICKS_TOKEN` y la configuración SMTP (ver README).
2. `npm run build` y luego `npm start`. Dejar abierta la terminal.
3. En otra terminal: `npm run piloto:monitor` (dejar corriendo los 7 días).
4. Entrar como `admin`, cambiar su clave y **crear una cuenta por persona** con clave temporal (jefe de turno, encargado de polvorín, supervisor). Desactivar las cuentas de prueba (`jefeturno`, `polvorin`, `supervisor`).
5. Capacitar 30 min por rol.
6. Cronometrar 5 registros en papel (hoja **Tiempos**).

## Días 2 a 7: operación en paralelo

- Cada vale emitido en papel se registra también en el sistema; al entregar el explosivo, el encargado lo **despacha** en el sistema.
- Al cierre de cada turno: conteo físico de los lotes en **Conciliación**.
- Una vez al día: **Enviar a la central** y `npm run piloto:respaldo`.
- Llenar una fila de la hoja **Registro diario** por turno y anotar todo problema en **Incidentes**.

| Día | Actividad adicional |
|---|---|
| 3 (mié 4) | Cronometrar 5 registros en el sistema (hoja Tiempos) |
| 4 (jue 5) | **Prueba sin red:** desconectar internet 1 h, seguir registrando, reconectar y enviar |
| 5 (vie 6) | **Simulacro de recuperación:** restaurar el último respaldo en otro equipo y cronometrar (hoja Simulacro) |
| 6 (sáb 7) | **Usabilidad y encuesta:** 5 tareas sin ayuda por participante |
| 7 (dom 8) | Conteo final, enviar a la central y ejecutar los comandos de cierre |

## Cierre (día 7)

```bash
npm run piloto:kpi -- --desde 2026-11-02 --hasta 2026-11-08
npm run prueba:dw -- --anio 2026 --mes 11 --usuario <supervisor> --password <clave>
```

Enviar al equipo de informe:

1. `Planilla_Piloto_MineBlast.xlsx` completa.
2. La carpeta `data/piloto/` (KPI y registro del monitor).
3. La carpeta de resultados de `scripts/pruebas-dw/resultados/`.
4. El PDF del reporte de noviembre descargado desde la pantalla Reportes.
5. 3 o 4 fotos del uso en faena (sin rostros ni datos personales), si la empresa lo autoriza.

**No envíe** la base `data/mineblast.db` ni el archivo `.env.local`.
