/*
 * MineBlast Control · Pruebas de interoperabilidad AWS ↔ Databricks (IO01–IO10)
 *
 * Automatiza lo que puede verificarse desde un script y deja guiadas las
 * pruebas que requieren una acción en una consola (revocar un secreto,
 * apagar el warehouse). Cada prueba deja evidencia en
 * scripts/pruebas-io/resultados/<fecha-hora>/ (sin secretos).
 *
 *   node scripts/pruebas-io/ejecutar.mjs --url https://SERVICIO.on.aws \
 *        [--usuario supervisor --password **** --codigo 123456] (IO02, IO06–IO08; código del 2.º factor)
 *        [--rds-host ENDPOINT-RDS]                          (IO09, desde fuera de la VPC)
 *        [--rds-url-sin-tls "postgres://...sslmode=disable"] (IO10, desde dentro de la VPC)
 *        [--io04 --usuario-jefe J --password-jefe P]        (IO04: crea 50 vales de prueba)
 *        [--io05]                                           (IO05: necesita DATABASE_URL de solo lectura)
 *        [--io06]                                           (IO06: con el warehouse APAGADO)
 *        [--io07]                                           (IO07: con el secreto OAuth REVOCADO)
 *
 * Databricks: DATABRICKS_CLIENT_ID/SECRET (la entidad de servicio de la
 * aplicación) o DATABRICKS_TOKEN, más DATABRICKS_SERVER_HOSTNAME/HTTP_PATH.
 *
 * IO04 escribe 50 vales con prefijo IO04- : ejecútela solo en el ambiente de
 * validación (antes de cargar datos reales) y anule esos vales después.
 * Ninguna prueba borra datos ni modifica permisos.
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PROYECTO = path.resolve(AQUI, "..", "..");
const require = createRequire(path.join(PROYECTO, "package.json"));

const arg = (n, d) => {
  const i = process.argv.indexOf("--" + n);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : d;
};
const bandera = (n) => process.argv.includes("--" + n);

for (const f of [".env.local", ".env"]) {
  const p = path.join(PROYECTO, f);
  if (!fs.existsSync(p)) continue;
  for (const linea of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const URL_BASE = (arg("url", "") || "").replace(/\/$/, "");
const HOST = process.env.DATABRICKS_SERVER_HOSTNAME || "dbc-ea1ad31e-4ac2.cloud.databricks.com";
const HTTP_PATH = process.env.DATABRICKS_HTTP_PATH || "/sql/1.0/warehouses/84ac3b16f41a8b1f";
// En Unity Catalog una entidad de servicio se nombra por su Application ID (UUID), no por su nombre visible.
const ENTIDAD = arg("entidad", process.env.DATABRICKS_CLIENT_ID || "mineblast-app");
const sello = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const SALIDA = path.join(AQUI, "resultados", sello);
fs.mkdirSync(SALIDA, { recursive: true });

const resultados = [];
function registrar(id, nombre, esperado, observado, veredicto, evidencia = "") {
  resultados.push({ id, nombre, esperado, observado, veredicto, evidencia });
  const m = veredicto === "CONFORME" ? "✔" : veredicto === "NO CONFORME" ? "✘" : "…";
  console.log(`${m} ${id} ${nombre}: ${veredicto} — ${observado}`);
}
const guardar = (nombre, datos) => fs.writeFileSync(path.join(SALIDA, nombre), typeof datos === "string" ? datos : JSON.stringify(datos, null, 2));

/* ---------- aplicación ---------- */
async function sesion(usuario, password, codigo) {
  const r = await fetch(URL_BASE + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: URL_BASE },
    body: JSON.stringify({ usuario, password, ...(codigo ? { codigo } : {}) }),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(`login ${usuario}: HTTP ${r.status}${j.codigo ? " " + j.codigo : ""}`);
  }
  return (r.headers.get("set-cookie") || "").split(";")[0];
}
async function api(cookie, ruta, metodo = "GET", cuerpo) {
  const t0 = performance.now();
  const r = await fetch(URL_BASE + ruta, {
    method: metodo,
    headers: { cookie, Origin: URL_BASE, ...(cuerpo ? { "Content-Type": "application/json" } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const ms = performance.now() - t0;
  let json = null;
  try { json = await r.json(); } catch { /* sin cuerpo */ }
  return { status: r.status, ms, json };
}

/* ---------- Databricks ---------- */
let dbx = null;
async function databricks() {
  if (dbx) return dbx;
  const { DBSQLClient } = require("@databricks/sql");
  const client = new DBSQLClient();
  const m2m = process.env.DATABRICKS_CLIENT_ID && process.env.DATABRICKS_CLIENT_SECRET;
  const c = await client.connect(
    m2m
      ? { host: HOST, path: HTTP_PATH, authType: "databricks-oauth", oauthClientId: process.env.DATABRICKS_CLIENT_ID, oauthClientSecret: process.env.DATABRICKS_CLIENT_SECRET }
      : { host: HOST, path: HTTP_PATH, token: process.env.DATABRICKS_TOKEN }
  );
  const s = await c.openSession();
  dbx = {
    async q(sql, namedParameters) {
      const op = await s.executeStatement(sql, { runAsync: true, maxRows: 10000, ...(namedParameters ? { namedParameters } : {}) });
      const filas = await op.fetchAll();
      await op.close();
      return JSON.parse(JSON.stringify(filas, (_, v) => (typeof v === "bigint" ? Number(v) : v)));
    },
    async cerrar() { await s.close().catch(() => {}); await client.close().catch(() => {}); },
  };
  return dbx;
}

console.log(`MineBlast Control · interoperabilidad AWS ↔ Databricks · ${new Date().toLocaleString("es-CL")}`);
console.log(`Aplicación: ${URL_BASE || "(sin --url)"} · Warehouse: ${HOST}${HTTP_PATH}\n`);

/* IO01 Lectura de secretos: la tarea arranca y usa la base (secretos leídos) */
if (URL_BASE) {
  try {
    const r = await fetch(URL_BASE + "/api/salud", { cache: "no-store" });
    const j = await r.json().catch(() => null);
    guardar("IO01_salud.json", { status: r.status, cuerpo: j });
    const ok = r.status === 200 && j?.base === "ok";
    registrar("IO01", "Lectura de secretos", "La tarea inicia y conecta a RDS con la credencial del secreto; ningún secreto en los registros",
      `/api/salud HTTP ${r.status} ${JSON.stringify(j)}. Complete con CloudWatch: buscar "DATABASE_URL" y "SECRET" en /ecs/mineblast-control (0 resultados)`,
      ok ? "PENDIENTE" : "NO CONFORME", "IO01_salud.json + captura de CloudWatch");
  } catch (e) {
    registrar("IO01", "Lectura de secretos", "La tarea responde", String(e.message || e), "NO CONFORME");
  }
} else registrar("IO01", "Lectura de secretos", "—", "Falta --url", "PENDIENTE");

/* IO02 Autenticación OAuth desde ECS: una ruta de la app consulta Databricks */
let cookieSup = "";
if (URL_BASE) {
  try {
    // En producción el supervisor tiene segundo factor: --codigo 123456 (código vigente de la app autenticadora).
    // El código del 2.º factor dura 30 s: si no viene en --codigo, se pide justo antes de iniciar sesión.
    let codigo = arg("codigo", "");
    if (!codigo && process.stdin.isTTY) {
      const rl = (await import("node:readline/promises")).createInterface({ input: process.stdin, output: process.stdout });
      codigo = (await rl.question("Código de 6 dígitos del autenticador (Enter si no usa MFA): ")).trim();
      rl.close();
    }
    cookieSup = await sesion(arg("usuario", "supervisor"), arg("password", process.env.MINEBLAST_PASSWORD || ""), codigo);
    const r = await api(cookieSup, "/api/analytics/estado?reintentar=1");
    guardar("IO02_estado_databricks.json", r);
    registrar("IO02", "Autenticación OAuth desde ECS", "La aplicación consulta Databricks con la entidad de servicio",
      `HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 160)}. Evidencia complementaria: Query History filtrado por ${ENTIDAD}`,
      r.status === 200 && r.json?.disponible === true ? "CONFORME" : "NO CONFORME", "IO02_estado_databricks.json + Query History");
  } catch (e) {
    registrar("IO02", "Autenticación OAuth desde ECS", "Consulta correcta", String(e.message || e), "NO CONFORME");
  }
} else registrar("IO02", "Autenticación OAuth desde ECS", "—", "Falta --url", "PENDIENTE");

/* IO03 Autorización mínima: la entidad no puede escribir en analytics (solo lectura de permisos) */
try {
  const d = await databricks();
  const g = await d.q(`SHOW GRANTS \`${ENTIDAD}\` ON SCHEMA mineblast.analytics`);
  guardar("IO03_grants_analytics.json", g);
  const escritura = g.filter((f) => /MODIFY|ALL PRIVILEGES|CREATE/i.test(String(f.ActionType ?? f.action_type ?? f.privilege ?? JSON.stringify(f))));
  registrar("IO03", "Autorización mínima", "Sin MODIFY/CREATE/ALL PRIVILEGES sobre analytics",
    escritura.length ? `Privilegios de escritura: ${JSON.stringify(escritura)}` : `${g.length} privilegio(s), ninguno de escritura`,
    escritura.length ? "NO CONFORME" : "CONFORME", "IO03_grants_analytics.json");
} catch (e) {
  registrar("IO03", "Autorización mínima", "SHOW GRANTS responde", String(e.message || e), "NO CONFORME");
}

/* IO04 Transferencia idempotente: 50 vales, dos sincronizaciones, 50 filas sin duplicados */
if (bandera("io04") && URL_BASE) {
  try {
    const jefe = await sesion(arg("usuario-jefe", "jefeturno"), arg("password-jefe", ""));
    const prefijo = `IO04-${sello.slice(0, 16)}`;
    const uuids = [];
    for (let i = 1; i <= 50; i++) {
      const u = randomUUID();
      const r = await api(jefe, "/api/vales", "POST", {
        registro_uuid: u, numero_vale: `${prefijo}-${String(i).padStart(2, "0")}`, fecha_vale: new Date().toISOString().slice(0, 10),
        turno: "DIA", sector: "PRUEBA IO", labor: "PRUEBA IO04", tipo: "PRUEBA", detalle: [{ explosivo: "EMULNOR 3000", cantidad: 1 }],
      });
      if (r.status !== 201 && r.status !== 200) throw new Error(`vale ${i}: HTTP ${r.status} ${JSON.stringify(r.json)}`);
      uuids.push(u);
    }
    const s1 = await api(jefe, "/api/sincronizacion", "POST");
    const s2 = await api(jefe, "/api/sincronizacion", "POST");
    const d = await databricks();
    const c = await d.q(
      `SELECT COUNT(*) AS filas, COUNT(DISTINCT registro_uuid) AS distintos FROM mineblast.operacional.vales WHERE numero_vale LIKE :p`,
      { p: `${prefijo}-%` }
    );
    guardar("IO04.json", { prefijo, sincronizacion_1: s1.json, sincronizacion_2: s2.json, conteo: c });
    const ok = Number(c[0]?.filas) === 50 && Number(c[0]?.distintos) === 50 && s1.json?.estado === "OK";
    registrar("IO04", "Transferencia idempotente", "50 filas en operacional, 50 registro_uuid distintos tras dos envíos",
      `${c[0]?.filas} filas, ${c[0]?.distintos} distintos; envío 1 ${s1.json?.estado}, envío 2 procesó ${s2.json?.vales_procesados ?? "?"} vales`,
      ok ? "CONFORME" : "NO CONFORME", `IO04.json (vales ${prefijo}-01..50)`);
  } catch (e) {
    registrar("IO04", "Transferencia idempotente", "50 filas sin duplicados", String(e.message || e), "NO CONFORME");
  }
} else registrar("IO04", "Transferencia idempotente", "—", "Use --io04 en el ambiente de validación (crea 50 vales de prueba)", "PENDIENTE");

/* IO05 Concordancia RDS ↔ Databricks: conteos por día de lo ya sincronizado */
if (bandera("io05")) {
  try {
    const pg = require("pg");
    const cli = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: /sslmode=disable/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false } });
    await cli.connect();
    const rds = (await cli.query(`SELECT fecha_vale::text AS dia, COUNT(*)::int AS vales FROM vale WHERE sincronizado = 1 GROUP BY 1 ORDER BY 1`)).rows;
    const rdsL = (await cli.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(cantidad_solicitada),0)::float AS suma FROM vale_detalle WHERE sincronizado = 1`)).rows[0];
    await cli.end();
    const d = await databricks();
    const dbxV = await d.q(`SELECT CAST(fecha_vale AS STRING) AS dia, COUNT(*) AS vales FROM mineblast.operacional.vales WHERE fuente_origen <> 'SINTETICO_VALIDACION' GROUP BY 1 ORDER BY 1`);
    const dbxL = (await d.q(`SELECT COUNT(*) AS n, COALESCE(SUM(cantidad), 0) AS suma FROM mineblast.operacional.vale_detalle`))[0];
    const mapa = new Map(dbxV.map((f) => [f.dia, Number(f.vales)]));
    const dif = rds.filter((f) => mapa.get(f.dia) !== f.vales);
    guardar("IO05.json", { rds, rds_lineas: rdsL, databricks: dbxV, databricks_lineas: dbxL, dias_con_diferencia: dif });
    const ok = dif.length === 0 && Number(dbxL.n) >= rdsL.n;
    registrar("IO05", "Concordancia RDS–Databricks", "Diferencia 0 en vales por día; líneas sincronizadas presentes",
      `${rds.length} días comparados, ${dif.length} con diferencia; líneas RDS ${rdsL.n} / Databricks ${dbxL.n}`, ok ? "CONFORME" : "NO CONFORME", "IO05.json");
  } catch (e) {
    registrar("IO05", "Concordancia RDS–Databricks", "Diferencia 0", String(e.message || e), "NO CONFORME");
  }
} else registrar("IO05", "Concordancia RDS–Databricks", "—", "Use --io05 con DATABASE_URL de solo lectura (dentro de la VPC)", "PENDIENTE");

/* IO06 Warehouse detenido / IO07 credencial revocada: se sincroniza y se revisa que nada se pierda */
for (const [id, nombre, flag, esperado] of [
  ["IO06", "Warehouse detenido", "io06", "Arranque en frío ≤ 3 min o registros conservados en la cola"],
  ["IO07", "Credencial revocada", "io07", "Error controlado, cola intacta, aviso al usuario"],
]) {
  if (!bandera(flag) || !URL_BASE || !cookieSup) {
    registrar(id, nombre, esperado, `Use --${flag} (${id === "IO06" ? "con el warehouse apagado" : "con el secreto OAuth revocado"}) y --url`, "PENDIENTE");
    continue;
  }
  const antes = await api(cookieSup, "/api/sincronizacion");
  const s = await api(cookieSup, "/api/sincronizacion", "POST");
  const despues = await api(cookieSup, "/api/sincronizacion");
  guardar(`${id}.json`, { antes: antes.json, envio: { status: s.status, ms: Math.round(s.ms), cuerpo: s.json }, despues: despues.json });
  const pend = (x) => (x?.vales?.pendientes ?? 0) + (x?.movimientos?.pendientes ?? 0) + (x?.conciliaciones?.pendientes ?? 0);
  const conservados = s.json?.estado === "OK" || pend(despues.json) >= pend(antes.json) - (s.json?.vales_procesados ?? 0) - (s.json?.movimientos_procesados ?? 0) - (s.json?.conciliaciones_procesadas ?? 0);
  const ok = id === "IO06"
    ? (s.json?.estado === "OK" && s.ms <= 180000) || (s.json?.estado !== "OK" && conservados)
    : s.status === 200 && s.json?.estado !== "OK" && conservados;
  registrar(id, nombre, esperado, `HTTP ${s.status}, estado ${s.json?.estado}, ${Math.round(s.ms / 1000)} s; pendientes antes ${pend(antes.json)}, después ${pend(despues.json)}`,
    ok ? "CONFORME" : "NO CONFORME", `${id}.json`);
}

/* IO08 Latencia de extremo a extremo del panel */
if (URL_BASE && cookieSup) {
  const hoy = new Date();
  const ruta = `/api/dashboard/filtrado?anio=${hoy.getFullYear()}&mes=${hoy.getMonth() + 1}`;
  const t = [];
  const estados = [];
  for (let i = 0; i < Number(arg("repeticiones", "30")); i++) {
    const r = await api(cookieSup, ruta);
    t.push(r.ms);
    estados.push(r.status);
  }
  const fallidas = estados.filter((e) => e !== 200).length;
  const c = t.slice(1).sort((a, b) => a - b);
  const p95 = c[Math.max(0, Math.ceil(0.95 * c.length) - 1)];
  guardar("IO08_latencias.json", { ruta, estados_http: estados, tiempos_ms: t.map(Math.round), p95_ms: Math.round(p95) });
  // Una respuesta 401/403/5xx es rápida pero no mide el panel: solo cuentan las consultas con HTTP 200.
  if (fallidas) {
    registrar("IO08", "Latencia de extremo a extremo", "p95 ≤ 5 s con respuestas HTTP 200",
      `${fallidas} de ${t.length} consultas sin HTTP 200 (p. ej. ${estados.find((e) => e !== 200)}); use una cuenta con VER_DASHBOARD (supervisor)`, "NO CONFORME", "IO08_latencias.json");
  } else {
    registrar("IO08", "Latencia de extremo a extremo", "p95 ≤ 5 s con el warehouse encendido",
      `p95 ${Math.round(p95)} ms en ${t.length} consultas HTTP 200 (primera ${Math.round(t[0])} ms)`, p95 <= 5000 ? "CONFORME" : "NO CONFORME", "IO08_latencias.json");
  }
} else registrar("IO08", "Latencia de extremo a extremo", "—", "Falta --url o la sesión de supervisor", "PENDIENTE");

/* IO09 Base sin acceso público: conexión TCP desde fuera de la VPC debe fallar */
const rdsHost = arg("rds-host", "");
if (rdsHost) {
  const r = await new Promise((resolve) => {
    const s = net.connect({ host: rdsHost, port: 5432, timeout: 8000 });
    s.once("connect", () => { s.destroy(); resolve("CONECTÓ"); });
    s.once("timeout", () => { s.destroy(); resolve("TIEMPO AGOTADO"); });
    s.once("error", (e) => resolve(`ERROR ${e.code || e.message}`));
  });
  guardar("IO09.txt", `${new Date().toISOString()} ${rdsHost}:5432 → ${r}\n`);
  registrar("IO09", "Base sin acceso público", "Conexión rechazada desde fuera de la VPC", `${rdsHost}:5432 → ${r}`, r === "CONECTÓ" ? "NO CONFORME" : "CONFORME", "IO09.txt");
} else registrar("IO09", "Base sin acceso público", "—", "Use --rds-host desde un equipo fuera de la VPC", "PENDIENTE");

/* IO10 Cifrado en tránsito: sin TLS, RDS (rds.force_ssl=1) debe rechazar */
const sinTls = arg("rds-url-sin-tls", "");
if (sinTls) {
  try {
    const pg = require("pg");
    const cli = new pg.Client({ connectionString: sinTls, ssl: false });
    await cli.connect();
    await cli.end();
    guardar("IO10.txt", "La conexión SIN TLS fue ACEPTADA\n");
    registrar("IO10", "Cifrado en tránsito", "Rechazo por rds.force_ssl", "La conexión sin TLS fue aceptada", "NO CONFORME", "IO10.txt");
  } catch (e) {
    const msg = String(e.message || e).replace(/password=[^\s]+/gi, "password=***");
    guardar("IO10.txt", `${new Date().toISOString()} rechazo: ${msg}\n`);
    const ok = /no encryption|SSL|pg_hba/i.test(msg);
    registrar("IO10", "Cifrado en tránsito", "Rechazo por rds.force_ssl", msg.slice(0, 160), ok ? "CONFORME" : "NO CONFORME", "IO10.txt");
  }
} else registrar("IO10", "Cifrado en tránsito", "—", "Use --rds-url-sin-tls desde dentro de la VPC (CloudShell en VPC)", "PENDIENTE");

/* ---------- resumen ---------- */
if (dbx) await dbx.cerrar();
resultados.sort((a, b) => a.id.localeCompare(b.id));
const n = (v) => resultados.filter((r) => r.veredicto === v).length;
guardar("resumen.json", { ejecutado: new Date().toISOString(), url: URL_BASE, host: HOST, resultados });
guardar("resumen.md", [
  `# Interoperabilidad AWS ↔ Databricks — ${new Date().toLocaleString("es-CL")}`,
  ``,
  `- Aplicación: ${URL_BASE || "—"} · Warehouse: ${HOST}${HTTP_PATH}`,
  `- Resultado: **${n("CONFORME")} conformes, ${n("NO CONFORME")} no conformes, ${n("PENDIENTE")} pendientes** de ${resultados.length}`,
  ``,
  `| ID | Prueba | Resultado esperado | Resultado observado | Veredicto | Evidencia |`,
  `|---|---|---|---|---|---|`,
  ...resultados.map((r) => `| ${r.id} | ${r.nombre} | ${r.esperado} | ${String(r.observado).replace(/\|/g, "/")} | ${r.veredicto} | ${r.evidencia} |`),
  ``,
].join("\n"));
console.log(`\nResultados en: ${SALIDA}`);
process.exit(resultados.some((r) => r.veredicto === "NO CONFORME") ? 1 : 0);
