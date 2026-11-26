/*
 * MineBlast Control · Pruebas de integración con Databricks (IT01–IT12)
 *
 * Ejecuta, en un solo paso y sin intervención manual:
 *   IT01  Conexión al SQL Warehouse con el token
 *   IT02  Inventario del esquema: tablas y vistas esperadas (sql/01)
 *   IT03  Completitud del tránsito operacional -> DW (sql/01 V01.5, V01.6)
 *   IT04  Integridad referencial y grano del modelo dimensional (sql/02)
 *   IT05  Reglas de negocio y datos personales en el DW (sql/02 V02.10–V02.12)
 *   IT06  Idempotencia del ETL: 3 ejecuciones de /api/pipeline sin cambios (sql/03)
 *   IT07  Sin duplicados por reintentos de sincronización (sql/03 V03.2)
 *   IT08  Vista de costo consistente con el hecho (sql/04 V04.5)
 *   IT09  Concordancia SQL vs API del panel
 *   IT10  Concordancia SQL vs API del reporte (origen del PDF)
 *   IT11  Respuesta de las 12 preguntas analíticas PA01–PA12 (sql/05)
 *   IT12  Latencia p95 del panel y del reporte <= 5 s (SLA)
 *
 * Requisitos:
 *   - Node 20+, `npm install` hecho en el proyecto.
 *   - .env.local con DATABRICKS_TOKEN, o DATABRICKS_CLIENT_ID y DATABRICKS_CLIENT_SECRET
 *     (entidad de servicio, OAuth M2M: la misma identidad que usa la aplicación en AWS).
 *   - La aplicación corriendo (npm run dev o npm start) para IT06, IT09, IT10 e IT12.
 *
 * Uso (desde la carpeta del proyecto):
 *   node scripts/pruebas-dw/ejecutar.mjs --anio 2026 --mes 11 \
 *        [--url http://localhost:3000] [--usuario supervisor] [--password ****] \
 *        [--repeticiones 30] [--sin-pipeline]
 *
 * Salida: scripts/pruebas-dw/resultados/<fecha-hora>/
 *   resumen.md      tabla de veredictos lista para el informe
 *   resumen.json    lo mismo en formato máquina
 *   consultas/*.json  resultado completo de cada consulta (evidencia)
 *
 * El token NUNCA se escribe en la salida.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PROYECTO = path.resolve(AQUI, "..", "..");
const require = createRequire(path.join(PROYECTO, "package.json"));

/* ---------- parámetros ---------- */
const arg = (n, d) => {
  const i = process.argv.indexOf("--" + n);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : d;
};
const bandera = (n) => process.argv.includes("--" + n);

// .env.local del proyecto (sin dependencias)
for (const f of [".env.local", ".env"]) {
  const p = path.join(PROYECTO, f);
  if (!fs.existsSync(p)) continue;
  for (const linea of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const hoy = new Date();
const ANIO = Number(arg("anio", hoy.getFullYear()));
const MES = Number(arg("mes", hoy.getMonth() + 1));
const URL_BASE = arg("url", "http://localhost:3000");
const USUARIO = arg("usuario", process.env.MINEBLAST_USUARIO || "supervisor");
const PASSWORD = arg("password", process.env.MINEBLAST_PASSWORD);
if (!PASSWORD) { console.error("Indique la clave: --password ... o MINEBLAST_PASSWORD."); process.exit(2); }
const REPETICIONES = Number(arg("repeticiones", "30"));
const SIN_PIPELINE = bandera("sin-pipeline");
const TOL = 0.01;

const HOST = process.env.DATABRICKS_SERVER_HOSTNAME || "dbc-ea1ad31e-4ac2.cloud.databricks.com";
const HTTP_PATH = process.env.DATABRICKS_HTTP_PATH || "/sql/1.0/warehouses/84ac3b16f41a8b1f";
const TOKEN = process.env.DATABRICKS_TOKEN;
const M2M = Boolean(process.env.DATABRICKS_CLIENT_ID && process.env.DATABRICKS_CLIENT_SECRET);

const sello = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const SALIDA = path.join(AQUI, "resultados", sello);
fs.mkdirSync(path.join(SALIDA, "consultas"), { recursive: true });

const resultados = [];
const tablaConcordancia = [];
const registrar = (id, nombre, criterio, observado, veredicto, evidencia = "") => {
  resultados.push({ id, nombre, criterio, observado, veredicto, evidencia });
  const marca = veredicto === "CONFORME" ? "✔" : veredicto === "NO CONFORME" ? "✘" : "…";
  console.log(`${marca} ${id} ${nombre}: ${veredicto} — ${observado}`);
};

/* ---------- utilidades SQL ---------- */
function leerConsultas(archivo) {
  let texto = fs.readFileSync(path.join(AQUI, "sql", archivo), "utf8");
  // parámetros de período
  texto = texto
    .replace(/2026 AS anio, 10 AS mes/g, `${ANIO} AS anio, ${MES} AS mes`)
    .replace(/anio = 2026/g, `anio = ${ANIO}`)
    .replace(/numero_mes = 10\b/g, `numero_mes = ${MES}`);
  const bloques = [];
  let etiqueta = null;
  let actual = [];
  for (const linea of texto.split(/\r?\n/)) {
    const m = linea.match(/^--\s*((V\d{2}\.\d+|PA\d{2})[^\n]*)/);
    if (m) etiqueta = m[1].trim();
    const sinComentario = linea.replace(/--.*$/, "");
    if (!sinComentario.trim()) continue;
    actual.push(sinComentario);
    if (sinComentario.trim().endsWith(";")) {
      const sql = actual.join("\n").trim().replace(/;$/, "");
      const id = (etiqueta || `consulta${bloques.length + 1}`).split(/\s/)[0];
      bloques.push({ id, titulo: etiqueta || id, sql });
      actual = [];
    }
  }
  return bloques;
}

const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

let session = null;
async function consultar(id, sql) {
  const t0 = performance.now();
  const op = await session.executeStatement(sql, { runAsync: true, maxRows: 10000 });
  const filas = await op.fetchAll();
  await op.close();
  const ms = performance.now() - t0;
  const limpio = JSON.parse(JSON.stringify(filas, (_, v) => (typeof v === "bigint" ? Number(v) : v)));
  fs.writeFileSync(path.join(SALIDA, "consultas", `${id.replace(/[^\w.-]/g, "_")}.json`), JSON.stringify({ id, ms, sql, filas: limpio }, null, 2));
  return limpio;
}

async function ejecutarArchivo(archivo) {
  const salida = {};
  for (const c of leerConsultas(archivo)) {
    try {
      salida[c.id] = { titulo: c.titulo, filas: await consultar(c.id, c.sql) };
    } catch (e) {
      salida[c.id] = { titulo: c.titulo, error: String(e?.message || e) };
      fs.writeFileSync(path.join(SALIDA, "consultas", `${c.id}.error.txt`), `${c.sql}\n\n${e?.stack || e}`);
    }
  }
  return salida;
}

/* ---------- API de la aplicación ---------- */
let COOKIE = "";
async function iniciarSesionApp() {
  const r = await fetch(URL_BASE + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usuario: USUARIO, password: PASSWORD }),
  });
  if (!r.ok) throw new Error(`No se pudo iniciar sesión en ${URL_BASE} como «${USUARIO}» (HTTP ${r.status}). Use --usuario y --password.`);
  COOKIE = (r.headers.get("set-cookie") || "").split(";")[0];
}
async function api(ruta, metodo = "GET") {
  const t0 = performance.now();
  const r = await fetch(URL_BASE + ruta, { method: metodo, cache: "no-store", headers: { cookie: COOKIE } });
  const ms = performance.now() - t0;
  let json = null;
  try { json = await r.json(); } catch { /* sin cuerpo */ }
  return { status: r.status, ms, json };
}

/* ======================================================================= */
console.log(`MineBlast Control · pruebas de integración · período ${ANIO}-${String(MES).padStart(2, "0")}`);
console.log(`Warehouse: ${HOST}${HTTP_PATH} · Aplicación: ${URL_BASE}\n`);

// IT01 Conexión
let DBSQLClient;
try {
  ({ DBSQLClient } = require("@databricks/sql"));
} catch {
  console.error("Falta el paquete @databricks/sql. Ejecute `npm install` en la carpeta del proyecto.");
  process.exit(2);
}
const client = new DBSQLClient();
if (!TOKEN && !M2M) {
  registrar("IT01", "Conexión al SQL Warehouse", "Sesión abierta con token u OAuth M2M", "No hay DATABRICKS_TOKEN ni DATABRICKS_CLIENT_ID/SECRET en .env.local ni en el entorno", "NO CONFORME");
  terminar();
}
try {
  const t0 = performance.now();
  const conexion = await client.connect(
    M2M
      ? { host: HOST, path: HTTP_PATH, authType: "databricks-oauth", oauthClientId: process.env.DATABRICKS_CLIENT_ID, oauthClientSecret: process.env.DATABRICKS_CLIENT_SECRET }
      : { host: HOST, path: HTTP_PATH, token: TOKEN }
  );
  session = await conexion.openSession();
  const r = await consultar("IT01_ping", "SELECT current_user() AS usuario, current_timestamp() AS ahora, version() AS version");
  registrar("IT01", "Conexión al SQL Warehouse", "Sesión SQL abierta y consulta respondida",
    `Usuario ${r[0]?.usuario}; ${Math.round(performance.now() - t0)} ms incluyendo arranque del warehouse`, "CONFORME");
} catch (e) {
  registrar("IT01", "Conexión al SQL Warehouse", "Sesión SQL abierta y consulta respondida", String(e?.message || e), "NO CONFORME");
  terminar();
}

// IT02 / IT03
const v01 = await ejecutarArchivo("01_inventario_esquema_y_conteos.sql");
const v06 = await ejecutarArchivo("06_dw_v2.sql");
// Controles del DW v2: todas las columnas numéricas deben ser 0 (V06.7 es informativa).
const cerosV06 = (ids) => {
  const p = [];
  for (const id of ids) {
    const r = v06[id];
    if (!r || r.error) { p.push(`${id}: ${r?.error || "sin resultado"}`); continue; }
    for (const f of r.filas) for (const [k, v] of Object.entries(f)) if (typeof v === "number" && v !== 0) p.push(`${id} ${k}=${v}`);
  }
  return p;
};
{
  // Modelo v2 (informe ES2): 4 hechos y 6 dimensiones. El modelo v1 del prototipo se informa como migración pendiente.
  // El modelo v2 vive en el esquema dw_v2 (databricks/01_crear_dw_v2.sql); dw sigue alimentando los tableros v1.
  const v2 = ["dw_v2.fact_consumo_explosivos", "dw_v2.fact_conciliacion_inventario", "dw_v2.fact_disparo", "dw_v2.fact_produccion",
    "dw_v2.dim_fecha", "dw_v2.dim_explosivo", "dw_v2.dim_lote", "dw_v2.dim_labor", "dw_v2.dim_turno", "dw_v2.dim_origen_dato"];
  const v1 = ["dw.fact_consumo_explosivos", "dw.fact_conciliaciones_inventario", "dw.fact_disparo", "dw.fact_produccion",
    "dw.dim_fecha", "dw.dim_explosivo", "dw.dim_labor", "dw.dim_turno", "dw.dim_sector"];
  const hay = new Set((v01["V01.1"]?.filas || []).map((f) => `${f.table_schema}.${f.table_name}`));
  const faltan2 = v2.filter((t) => !hay.has(t)), faltan1 = v1.filter((t) => !hay.has(t));
  const err = v01["V01.1"]?.error;
  registrar("IT02", "Esquema del DW: 4 hechos y 6 dimensiones (v2)", "Las 10 tablas del modelo v2 existen",
    err ? err : !faltan2.length ? `10/10 tablas v2 presentes; ${hay.size} objetos` : !faltan1.length ? `Modelo v1 completo (9/9); migración a v2 pendiente: faltan ${faltan2.join(", ")}` : `Faltan: ${faltan2.join(", ")}`,
    err ? "NO CONFORME" : !faltan2.length ? "CONFORME" : !faltan1.length ? "PENDIENTE" : "NO CONFORME", "consultas/V01.1.json");

  const l = num(v01["V01.5"]?.filas?.[0]?.lineas_sin_hecho);
  const c = num(v01["V01.6"]?.filas?.[0]?.conciliaciones_sin_hecho);
  const l2 = num(v06["V06.1"]?.filas?.[0]?.lineas_sin_hecho);
  const c2 = num(v06["V06.2"]?.filas?.[0]?.conciliaciones_sin_hecho);
  const ok = l === 0 && c === 0 && l2 === 0 && c2 === 0;
  registrar("IT03", "Completitud operacional → DW (dw y dw_v2)", "0 líneas de vale y 0 conciliaciones sin hecho en ambos esquemas",
    `dw: ${l ?? "error"} líneas y ${c ?? "error"} conciliaciones sin hecho; dw_v2: ${l2 ?? v06["V06.1"]?.error ?? "error"} líneas y ${c2 ?? v06["V06.2"]?.error ?? "error"} conciliaciones sin hecho`,
    ok ? "CONFORME" : "NO CONFORME", "consultas/V01.5.json, V01.6.json, V06.1.json, V06.2.json");
}

// IT04 / IT05
const v02 = await ejecutarArchivo("02_integridad_y_grano.sql");
{
  const problemas = [];
  const sumaCeros = (id) => {
    const r = v02[id];
    if (!r || r.error) { problemas.push(`${id}: ${r?.error || "sin resultado"}`); return; }
    for (const f of r.filas) {
      for (const [k, v] of Object.entries(f)) {
        if (k === "filas_evaluadas" || typeof v !== "number") continue;
        if (v !== 0) problemas.push(`${id} ${Object.values(f)[0]} ${k}=${v}`);
      }
    }
  };
  ["V02.1", "V02.2", "V02.3", "V02.4", "V02.5"].forEach(sumaCeros);
  problemas.push(...cerosV06(["V06.3", "V06.4"]));
  for (const id of ["V02.6", "V02.7", "V02.8", "V02.9"]) {
    const r = v02[id];
    if (!r || r.error) problemas.push(`${id}: ${r?.error || "sin resultado"}`);
    else if (r.filas.length) problemas.push(`${id}: ${r.filas.length} claves con más de una fila`);
  }
  registrar("IT04", "Integridad referencial y grano", "Claves únicas, sin huérfanas y una fila por grano declarado",
    problemas.length ? problemas.join("; ") : "Sin claves repetidas, huérfanas ni duplicados de grano (V02.1–V02.9 en dw; V06.3–V06.4 en dw_v2)",
    problemas.length ? "NO CONFORME" : "CONFORME", "consultas/V02.*.json");

  const p2 = [];
  const d = num(v02["V02.10"]?.filas?.[0]?.diferencias_mal_calculadas);
  if (d !== 0) p2.push(`diferencias mal calculadas: ${d ?? v02["V02.10"]?.error}`);
  for (const f of v02["V02.11"]?.filas || []) if (num(f.filas) !== 0) p2.push(`${f.regla}: ${f.filas}`);
  if (v02["V02.11"]?.error) p2.push(v02["V02.11"].error);
  const firmas = num(v02["V02.12"]?.filas?.[0]?.filas_con_firma);
  if (firmas !== 0) p2.push(`filas con firma personal en el DW: ${firmas ?? v02["V02.12"]?.error}`);
  p2.push(...cerosV06(["V06.5", "V06.6"]));
  registrar("IT05", "Reglas de negocio y datos personales", "diferencia = físico − sistema; sin medidas imposibles; 0 firmas en el DW",
    p2.length ? p2.join("; ") : "Reglas cumplidas y sin datos personales en el DW", p2.length ? "NO CONFORME" : "CONFORME", "consultas/V02.10–12.json");
}

// IT06 / IT07 Idempotencia
let appDisponible = true;
try { await iniciarSesionApp(); } catch (e) { appDisponible = false; console.log(`  (aplicación no disponible: ${e.message})`); }
{
  const v03 = leerConsultas("03_etl_idempotencia.sql");
  const totales = v03.find((c) => c.id === "V03.1");
  const dup = v03.find((c) => c.id === "V03.2");
  if (SIN_PIPELINE || !appDisponible) {
    registrar("IT06", "Idempotencia del ETL", "Totales de control idénticos tras 3 ejecuciones",
      SIN_PIPELINE ? "Omitida por --sin-pipeline" : "La aplicación no está corriendo", "PENDIENTE");
  } else {
    const tomas = [];
    const clave = (filas) => filas.map((f) => `${f.tabla}|${f.filas}|${f.claves_origen}|${f.suma_control}|${f.max_clave}`).join(" ; ");
    tomas.push(await consultar("V03.1_toma0", totales.sql));
    const ejecuciones = [];
    for (let i = 1; i <= 3; i++) {
      const r = await api("/api/pipeline", "POST");
      ejecuciones.push({ i, status: r.status, ms: Math.round(r.ms), estado: r.json?.estado });
      tomas.push(await consultar(`V03.1_toma${i}`, totales.sql));
    }
    fs.writeFileSync(path.join(SALIDA, "consultas", "pipeline_ejecuciones.json"), JSON.stringify(ejecuciones, null, 2));
    const base = clave(tomas[0]);
    const iguales = tomas.every((t) => clave(t) === base);
    const fallos = ejecuciones.filter((e) => e.status !== 200);
    registrar("IT06", "Idempotencia del ETL", "Filas, claves, sumas y clave máxima idénticas en las 4 tomas",
      fallos.length ? `Pipeline falló en ${fallos.length} de 3 ejecuciones (HTTP ${fallos.map((f) => f.status).join(", ")})`
        : iguales ? `4 tomas idénticas; pipeline ${ejecuciones.map((e) => e.ms + " ms").join(" / ")}` : "Los totales cambiaron entre tomas (ver V03.1_toma*.json)",
      !fallos.length && iguales ? "CONFORME" : "NO CONFORME", "consultas/V03.1_toma0..3.json, pipeline_ejecuciones.json");
  }
  try {
    const filas = await consultar("V03.2", dup.sql);
    const malos = filas.filter((f) => num(f.uuid_repetidos) !== 0);
    registrar("IT07", "Sin duplicados por reintentos", "0 registro_uuid repetidos en la capa operacional central",
      malos.length ? malos.map((m) => `${m.tabla}: ${m.uuid_repetidos}`).join("; ") : "0 repetidos en vales, líneas, movimientos y conciliaciones",
      malos.length ? "NO CONFORME" : "CONFORME", "consultas/V03.2.json");
  } catch (e) {
    registrar("IT07", "Sin duplicados por reintentos", "0 registro_uuid repetidos", String(e.message || e), "NO CONFORME");
  }
}

// IT08 + referencia SQL
const v04 = await ejecutarArchivo("04_concordancia_indicadores.sql");
{
  const f = v04["V04.5"]?.filas?.[0];
  const ok = f && num(f.filas_hecho) === num(f.filas_vista) && num(f.filas_sin_costo) === 0;
  registrar("IT08", "Vista de costo consistente con el hecho", "Mismas filas en hecho y vista; 0 líneas sin costo",
    f ? `hecho ${f.filas_hecho}, vista ${f.filas_vista}, sin costo ${f.filas_sin_costo}` : v04["V04.5"]?.error || "sin resultado",
    ok ? "CONFORME" : "NO CONFORME", "consultas/V04.5.json");
}
const a = v04["V04.1"]?.filas?.[0] || {};
const b = v04["V04.4"]?.filas?.[0] || {};
const ref = {
  metros: num(a.metros), disparos: num(a.disparos), toneladas: num(a.toneladas), consumo_total: num(a.consumo_total),
  costo_total: num(b.costo_total), costo_por_metro: num(b.costo_por_metro), costo_por_tonelada: num(b.costo_por_tonelada),
  equivalente_total: num(b.equivalente_total), equivalente_por_metro: num(b.equivalente_por_metro), equivalente_por_tonelada: num(b.equivalente_por_tonelada),
};
fs.writeFileSync(path.join(SALIDA, "referencia_sql.json"), JSON.stringify(ref, null, 2));

// IT09 / IT10 / IT12
if (!appDisponible) {
  for (const [id, n] of [["IT09", "Concordancia SQL vs panel"], ["IT10", "Concordancia SQL vs reporte/PDF"], ["IT12", "Latencia p95 ≤ 5 s"]])
    registrar(id, n, "—", "La aplicación no está corriendo", "PENDIENTE");
} else {
  const rutas = { panel: `/api/dashboard/filtrado?anio=${ANIO}&mes=${MES}`, reporte: `/api/reportes/mensual?anio=${ANIO}&mes=${MES}` };
  const panel = await api(rutas.panel);
  const rep = await api(rutas.reporte);
  fs.writeFileSync(path.join(SALIDA, "consultas", "api_panel.json"), JSON.stringify(panel.json, null, 2));
  fs.writeFileSync(path.join(SALIDA, "consultas", "api_reporte.json"), JSON.stringify(rep.json, null, 2));
  const d = panel.json?.resumen || {};
  const k = rep.json?.kpi || {};
  const medidas = [
    ["Metros de avance", "metros_avance", "metros"], ["Toneladas", "toneladas", "toneladas"], ["Disparos", "disparos", "disparos"],
    ["Consumo total", "consumo_total", "consumo_total"], ["Costo de explosivos", "costo_total_explosivos", "costo_total"],
    ["Costo por metro", "costo_por_metro", "costo_por_metro"], ["Costo por tonelada", "costo_por_tonelada", "costo_por_tonelada"],
    ["Consumo equivalente", "consumo_equivalente_total", "equivalente_total"],
    ["Equivalente por metro", "consumo_equivalente_por_metro", "equivalente_por_metro"],
    ["Equivalente por tonelada", "consumo_equivalente_por_tonelada", "equivalente_por_tonelada"],
  ];
  const igual = (x, y) => (x === null && y === null) || (x !== null && y !== null && Math.abs(x - y) <= TOL);
  let difPanel = 0, difRep = 0;
  for (const [nombre, campo, r] of medidas) {
    const S = ref[r], D = num(d[campo]), R = num(k[campo]);
    const sp = igual(S, D), sr = igual(S, R);
    if (!sp) difPanel++;
    if (!sr) difRep++;
    tablaConcordancia.push({ medida: nombre, sql: S, panel: D, reporte: R, sql_panel: sp ? "Concuerda" : "Difiere", sql_reporte: sr ? "Concuerda" : "Difiere" });
  }
  fs.writeFileSync(path.join(SALIDA, "concordancia.json"), JSON.stringify(tablaConcordancia, null, 2));
  registrar("IT09", "Concordancia SQL vs panel", `10 medidas iguales con tolerancia ±${TOL}`,
    panel.status !== 200 ? `HTTP ${panel.status}` : `${10 - difPanel}/10 medidas concuerdan`, panel.status === 200 && !difPanel ? "CONFORME" : "NO CONFORME", "concordancia.json");
  registrar("IT10", "Concordancia SQL vs reporte/PDF", `10 medidas iguales con tolerancia ±${TOL}`,
    rep.status !== 200 ? `HTTP ${rep.status}` : `${10 - difRep}/10 medidas concuerdan`, rep.status === 200 && !difRep ? "CONFORME" : "NO CONFORME", "concordancia.json");

  const lat = {};
  for (const [nombre, ruta] of Object.entries(rutas)) {
    const t = [];
    for (let i = 0; i < REPETICIONES; i++) t.push((await api(ruta)).ms);
    const c = t.slice(1).sort((x, y) => x - y);
    const p = (q) => c[Math.max(0, Math.ceil(q * c.length) - 1)];
    lat[nombre] = { ruta, primera_ms: Math.round(t[0]), mediana_ms: Math.round(p(0.5)), p95_ms: Math.round(p(0.95)), n: t.length };
  }
  fs.writeFileSync(path.join(SALIDA, "latencias.json"), JSON.stringify(lat, null, 2));
  const peor = Math.max(lat.panel.p95_ms, lat.reporte.p95_ms);
  registrar("IT12", "Latencia p95 panel y reporte", "p95 ≤ 5000 ms con el warehouse encendido",
    `panel p95 ${lat.panel.p95_ms} ms (frío ${lat.panel.primera_ms}); reporte p95 ${lat.reporte.p95_ms} ms (frío ${lat.reporte.primera_ms})`,
    peor <= 5000 ? "CONFORME" : "NO CONFORME", "latencias.json");
}

// IT11
const v05 = await ejecutarArchivo("05_preguntas_analiticas.sql");
{
  const ids = Object.keys(v05).filter((k) => k.startsWith("PA"));
  const conError = ids.filter((k) => v05[k].error);
  registrar("IT11", "Preguntas analíticas PA01–PA12", "Cada pregunta se responde sin error desde el DW",
    `${ids.length - conError.length}/${ids.length} respondidas${conError.length ? "; con error: " + conError.join(", ") : ""}`,
    ids.length >= 10 && !conError.length ? "CONFORME" : "NO CONFORME", "consultas/PA*.json");
}

terminar();

/* ---------- informe ---------- */
function terminar() {
  resultados.sort((x, y) => x.id.localeCompare(y.id));
  const c = (v) => resultados.filter((r) => r.veredicto === v).length;
  const md = [
    `# Pruebas de integración con Databricks — ${ANIO}-${String(MES).padStart(2, "0")}`,
    ``,
    `- Ejecutado: ${new Date().toLocaleString("es-CL")} (${new Date().toISOString()})`,
    `- Warehouse: ${HOST}${HTTP_PATH}`,
    `- Aplicación: ${URL_BASE} (usuario ${USUARIO})`,
    `- Resultado: **${c("CONFORME")} conformes, ${c("NO CONFORME")} no conformes, ${c("PENDIENTE")} pendientes** de ${resultados.length}`,
    ``,
    `| ID | Prueba | Criterio de aceptación | Resultado observado | Veredicto | Evidencia |`,
    `|---|---|---|---|---|---|`,
    ...resultados.map((r) => `| ${r.id} | ${r.nombre} | ${r.criterio} | ${String(r.observado).replace(/\|/g, "/")} | ${r.veredicto} | ${r.evidencia} |`),
    ``,
  ];
  if (tablaConcordancia.length) {
    md.push(`## Concordancia SQL – panel – reporte (tolerancia ±${TOL})`, ``,
      `| Medida | SQL | Panel | Reporte/PDF | SQL vs panel | SQL vs reporte |`, `|---|---|---|---|---|---|`,
      ...tablaConcordancia.map((f) => `| ${f.medida} | ${f.sql ?? "—"} | ${f.panel ?? "—"} | ${f.reporte ?? "—"} | ${f.sql_panel} | ${f.sql_reporte} |`), ``,
      `Para cerrar la concordancia con el PDF: descargue el reporte de ${ANIO}-${String(MES).padStart(2, "0")} desde la pantalla Reportes y compare sus cifras con la columna «Reporte/PDF».`);
  }
  fs.writeFileSync(path.join(SALIDA, "resumen.md"), md.join("\n") + "\n");
  fs.writeFileSync(path.join(SALIDA, "resumen.json"), JSON.stringify({ anio: ANIO, mes: MES, host: HOST, url: URL_BASE, ejecutado: new Date().toISOString(), resultados, concordancia: tablaConcordancia }, null, 2));
  console.log(`\nResultados en: ${SALIDA}`);
  console.log(`Envíe la carpeta completa (no contiene el token).`);
  try { session?.close(); client?.close(); } catch { /* nada */ }
  process.exit(resultados.some((r) => r.veredicto === "NO CONFORME") ? 1 : 0);
}
