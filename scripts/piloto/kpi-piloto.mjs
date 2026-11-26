/*
 * MineBlast Control · Cálculo de KPI y SLA del piloto
 *
 * Lee la base local (data/mineblast.db) y el registro del monitor
 * (data/piloto/disponibilidad.jsonl) y calcula los indicadores del piloto
 * para el período indicado. No modifica la base (se abre en solo lectura).
 *
 *   npm run piloto:kpi -- --desde 2026-11-02 --hasta 2026-11-08
 *
 * Salida: data/piloto/kpi-<desde>_<hasta>.md y .json
 * Los indicadores que dependen de observación en terreno (tareas sin ayuda,
 * tiempo papel vs sistema, simulacro de recuperación) se registran en la
 * planilla Excel del piloto y se combinan en el informe.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(path.join(process.cwd(), "package.json"));
const Database = require("better-sqlite3");

const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const DESDE = arg("desde");
const HASTA = arg("hasta");
const BASE = arg("base", path.join(process.cwd(), "data", "mineblast.db"));
if (!DESDE || !HASTA) {
  console.error("Indique el período: --desde AAAA-MM-DD --hasta AAAA-MM-DD");
  process.exit(1);
}
const db = new Database(BASE, { readonly: true, fileMustExist: true });
const uno = (sql, ...p) => db.prepare(sql).get(...p);
const todos = (sql, ...p) => db.prepare(sql).all(...p);
const pct = (a, b) => (b > 0 ? Math.round((1000 * a) / b) / 10 : null);
const mediana = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
// Modelo v2 (tablas en singular) o base v11 sin migrar: se lee la que exista.
const V2 = Boolean(uno(`SELECT 1 AS si FROM sqlite_master WHERE type = 'table' AND name = 'vale'`));
const T = V2
  ? {
      vales: `(SELECT v.id, v.registro_uuid, v.fecha_vale, t.codigo AS turno, l.nombre AS labor, v.supervisor, v.creado_en
                 FROM vale v JOIN turno t ON t.id = v.turno_id JOIN labor l ON l.id = v.labor_id)`,
      detalle: `(SELECT d.vale_id, d.cantidad_solicitada AS cantidad, e.nombre AS explosivo, u.codigo AS unidad, lo.codigo_lote AS lote,
                        d.sincronizado, d.fecha_sincronizacion, d.creado_en
                   FROM vale_detalle d JOIN explosivo e ON e.id = d.explosivo_id JOIN unidad_medida u ON u.id = e.unidad_id
                   LEFT JOIN lote lo ON lo.id = d.lote_id)`,
      despachos: `(SELECT vale_id, creado_en FROM movimiento_inventario WHERE tipo_movimiento_id = 2)`,
      cola: "cola_envio",
      conciliaciones: "conciliacion",
    }
  : {
      vales: "vales",
      detalle: "vale_detalle",
      despachos: `(SELECT vale_id, creado_en FROM movimientos_inventario WHERE tipo_movimiento = 'DESPACHO')`,
      cola: "sincronizacion",
      conciliaciones: "conciliaciones",
    };
const percentil = (xs, q) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(q * s.length) - 1)];
};
const r1 = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
const minutos = (a, b) => (Date.parse(b.replace(" ", "T") + "Z") - Date.parse(a.replace(" ", "T") + "Z")) / 60000;

// Vales del período (fecha del vale, calendario local)
const vales = todos(`SELECT * FROM ${T.vales} x WHERE fecha_vale BETWEEN ? AND ? ORDER BY id`, DESDE, HASTA);
const ids = vales.map((v) => v.id);
const enIds = ids.length ? `(${ids.join(",")})` : "(-1)";
const detalle = todos(`SELECT * FROM ${T.detalle} x WHERE vale_id IN ${enIds}`);
const porVale = new Map();
for (const d of detalle) (porVale.get(d.vale_id) || porVale.set(d.vale_id, []).get(d.vale_id)).push(d);

// K01 Trazabilidad de origen: UUID + evento de auditoría de creación del vale
const auditados = new Set(todos(`SELECT registro_id FROM auditoria WHERE entidad = 'VALE' AND registro_id IN ${enIds}`).map((r) => r.registro_id));
const trazables = vales.filter((v) => v.registro_uuid && auditados.has(v.id)).length;

// K02 Completitud de campos críticos
const completo = (v) => {
  const lineas = (porVale.get(v.id) || []).filter((d) => d.cantidad > 0);
  return Boolean(v.fecha_vale && v.turno && v.labor && v.supervisor && lineas.length && lineas.every((d) => d.explosivo && d.unidad && d.lote));
};
const completos = vales.filter(completo).length;

// Ciclo solicitud → despacho
const despachos = todos(
  `SELECT v.id, v.creado_en AS creado, MIN(m.creado_en) AS despachado
     FROM ${T.vales} v JOIN ${T.despachos} m ON m.vale_id = v.id
    WHERE v.id IN ${enIds} GROUP BY v.id`
);
const ciclos = despachos.map((d) => minutos(d.creado, d.despachado)).filter((x) => x >= 0);

// Envío a la central (oportunidad del dato)
const lineasEnviadas = detalle.filter((d) => d.sincronizado === 1 && d.fecha_sincronizacion);
const demoras = lineasEnviadas.map((d) => minutos(d.creado_en, d.fecha_sincronizacion.replace("T", " ").replace(/\..*$/, "").replace("Z", ""))).filter((x) => x >= 0);
const cola = uno(`SELECT COUNT(*) n FROM ${T.cola} WHERE estado <> 'SINCRONIZADO' AND date(creado_en) BETWEEN ? AND ?`, DESDE, HASTA).n;
const reintentos = uno(`SELECT COUNT(*) n FROM ${T.cola} WHERE intentos > 1 AND date(creado_en) BETWEEN ? AND ?`, DESDE, HASTA).n;
const duplicados = uno(`SELECT COUNT(*) n FROM (SELECT registro_uuid FROM ${T.cola} GROUP BY entidad, registro_uuid, operacion HAVING COUNT(*) > 1)`).n;

// K05 / K06 Conciliación
const conc = todos(`SELECT * FROM ${T.conciliaciones} WHERE fecha BETWEEN ? AND ?`, DESDE, HASTA);
const sinDif = conc.filter((c) => Math.abs(c.diferencia) < 1e-9).length;
const difAbs = conc.reduce((s, c) => s + Math.abs(c.diferencia), 0);
const ajustadas = conc.filter((c) => c.ajuste_generado === 1).length;

// Uso y seguridad
const usuariosActivos = uno(`SELECT COUNT(DISTINCT usuario) n FROM auditoria WHERE accion = 'LOGIN' AND date(fecha) BETWEEN ? AND ?`, DESDE, HASTA).n;
const loginsFallidos = uno(`SELECT COUNT(*) n FROM auditoria WHERE accion IN ('LOGIN_FALLIDO','LOGIN_BLOQUEADO') AND date(fecha) BETWEEN ? AND ?`, DESDE, HASTA).n;
const eventos = uno(`SELECT COUNT(*) n FROM auditoria WHERE date(fecha) BETWEEN ? AND ?`, DESDE, HASTA).n;
const porDia = todos(`SELECT fecha_vale AS dia, COUNT(*) n FROM ${T.vales} x WHERE fecha_vale BETWEEN ? AND ? GROUP BY fecha_vale ORDER BY 1`, DESDE, HASTA);

// Disponibilidad (monitor)
const archivoMonitor = path.join(path.dirname(BASE), "piloto", "disponibilidad.jsonl");
let disp = null;
if (fs.existsSync(archivoMonitor)) {
  const muestras = fs.readFileSync(archivoMonitor, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
    .filter((m) => { const d = new Date(m.ts); const l = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; return l >= DESDE && l <= HASTA; });
  const ok = muestras.filter((m) => m.ok);
  disp = {
    muestras: muestras.length,
    ok: ok.length,
    disponibilidad: pct(ok.length, muestras.length),
    p95_ms: percentil(ok.map((m) => m.ms), 0.95),
    caidas: muestras.filter((m) => !m.ok).map((m) => m.ts),
  };
}

const K = [
  { id: "K01", nombre: "Trazabilidad de origen", meta: "100 %", valor: pct(trazables, vales.length), unidad: "%", base: `${trazables}/${vales.length} vales`, cumple: (v) => v === 100 },
  { id: "K02", nombre: "Completitud de campos críticos", meta: "≥ 95 %", valor: pct(completos, vales.length), unidad: "%", base: `${completos}/${vales.length} vales`, cumple: (v) => v >= 95 },
  { id: "K04", nombre: "Registros duplicados por reintentos", meta: "0", valor: duplicados, unidad: "", base: `${reintentos} envíos con reintento`, cumple: (v) => v === 0 },
  { id: "K05", nombre: "Conciliaciones sin diferencia", meta: "Línea base", valor: pct(sinDif, conc.length), unidad: "%", base: `${sinDif}/${conc.length} conteos`, cumple: null },
  { id: "K06", nombre: "Diferencia absoluta de inventario", meta: "Línea base", valor: r1(difAbs), unidad: "u.", base: `${ajustadas} ajustes autorizados`, cumple: null },
  { id: "K09", nombre: "Mediana solicitud → despacho", meta: "Línea base", valor: r1(mediana(ciclos)), unidad: "min", base: `${ciclos.length} vales despachados; p90 ${r1(percentil(ciclos, 0.9)) ?? "—"} min`, cumple: null },
  { id: "K10", nombre: "Líneas enviadas a la central", meta: "100 % al cierre", valor: pct(lineasEnviadas.length, detalle.length), unidad: "%", base: `${lineasEnviadas.length}/${detalle.length} líneas; ${cola} en cola`, cumple: (v) => v === 100 },
  { id: "K11", nombre: "Demora de envío p95", meta: "≤ 24 h", valor: r1(percentil(demoras, 0.95) !== null ? percentil(demoras, 0.95) / 60 : null), unidad: "h", base: `mediana ${r1(mediana(demoras) !== null ? mediana(demoras) / 60 : null) ?? "—"} h`, cumple: (v) => v <= 24 },
  { id: "SLA-D", nombre: "Disponibilidad (monitor cada 5 min)", meta: "≥ 95 %", valor: disp?.disponibilidad ?? null, unidad: "%", base: disp ? `${disp.ok}/${disp.muestras} sondeos OK` : "sin registro del monitor", cumple: (v) => v >= 95 },
];
for (const k of K) k.estado = k.valor === null ? "SIN DATOS" : k.cumple === null ? "LÍNEA BASE" : k.cumple(k.valor) ? "CUMPLE" : "NO CUMPLE";

const resumen = {
  periodo: { desde: DESDE, hasta: HASTA }, base: BASE, calculado: new Date().toISOString(),
  uso: { vales: vales.length, lineas: detalle.length, despachados: despachos.length, conciliaciones: conc.length, usuarios_activos: usuariosActivos, eventos_auditoria: eventos, logins_fallidos: loginsFallidos, vales_por_dia: porDia },
  indicadores: K.map((k) => Object.fromEntries(Object.entries(k).filter(([campo]) => campo !== "cumple"))),
  disponibilidad: disp,
};

const md = [
  `# KPI del piloto MineBlast Control — ${DESDE} a ${HASTA}`, ``,
  `Calculado el ${new Date().toLocaleString("es-CL")} desde la base local en solo lectura.`, ``,
  `## Uso del sistema`, ``,
  `| Medida | Valor |`, `|---|---|`,
  `| Vales registrados | ${vales.length} |`, `| Líneas de explosivo | ${detalle.length} |`, `| Vales despachados | ${despachos.length} |`,
  `| Conteos físicos (conciliaciones) | ${conc.length} |`, `| Usuarios distintos que ingresaron | ${usuariosActivos} |`,
  `| Eventos de auditoría | ${eventos} |`, `| Ingresos fallidos o bloqueados | ${loginsFallidos} |`, ``,
  `Vales por día: ${porDia.map((d) => `${d.dia}: ${d.n}`).join(" · ") || "—"}`, ``,
  `## Indicadores`, ``,
  `| ID | Indicador | Meta | Resultado | Base de cálculo | Estado |`, `|---|---|---|---|---|---|`,
  ...K.map((k) => `| ${k.id} | ${k.nombre} | ${k.meta} | ${k.valor ?? "—"} ${k.valor !== null ? k.unidad : ""} | ${k.base} | ${k.estado} |`), ``,
];
if (disp?.caidas?.length) md.push(`Caídas registradas por el monitor: ${disp.caidas.join(", ")}`, ``);

const dir = path.join(path.dirname(BASE), "piloto");
fs.mkdirSync(dir, { recursive: true });
const nombre = `kpi-${DESDE}_${HASTA}`;
fs.writeFileSync(path.join(dir, nombre + ".md"), md.join("\n") + "\n");
fs.writeFileSync(path.join(dir, nombre + ".json"), JSON.stringify(resumen, null, 2));
console.log(md.join("\n"));
console.log(`\nGuardado en ${path.join(dir, nombre)}.md / .json`);
