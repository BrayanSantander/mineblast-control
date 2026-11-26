/*
 * MineBlast Control · Ensayo automático de la demostración ES3
 *
 * Ejecuta en Chrome, en el mismo orden, las acciones de DEMO_ES3_MINEBLAST.md
 * sobre la base de demostración (npm run demo:datos) y verifica cada
 * resultado esperado. Sirve para ensayar el día anterior y detectar a tiempo
 * cualquier paso que no responda como dice la guía.
 *
 *   npm run demo:datos
 *   MINEBLAST_DATA_DIR=data-demo npm run dev          (en otra terminal)
 *   npm install --no-save puppeteer
 *   node scripts/demo/ensayo.mjs [--url http://localhost:3000] [--visible]
 *
 * Modifica la base de demostración (despacha DEMO-0201, autoriza el ajuste, …):
 * para la demo real vuelva a sembrarla (borre data-demo/ y ejecute npm run demo:datos).
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : d; };
const U = (arg("url", "http://localhost:3000") || "").replace(/\/$/, "");
const CLAVE = arg("clave", process.env.MINEBLAST_DEMO_CLAVE);
if (!CLAVE) { console.error("Indique la clave de las cuentas: --clave ... o MINEBLAST_DEMO_CLAVE."); process.exit(2); }
const require = createRequire(path.join(AQUI, "..", "..", "package.json"));
let puppeteer;
try { puppeteer = require(process.env.PUPPETEER_PATH || "puppeteer"); } catch { console.error("Falta Puppeteer:  npm install --no-save puppeteer"); process.exit(2); }

const SALIDA = path.join(AQUI, "ensayos", new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19));
fs.mkdirSync(SALIDA, { recursive: true });
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ headless: !process.argv.includes("--visible"), executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
const errores = [];
const segmentos = [];

async function sesion(usuario) {
  const ctx = await b.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport({ width: 1366, height: 860 });
  p.on("pageerror", (e) => errores.push(`${usuario}: ${e.message}`));
  p.on("dialog", (d) => d.accept());
  await p.goto(U + "/login", { waitUntil: "networkidle0" });
  await p.type("input:not([type=password]):not([type=checkbox])", usuario);
  await p.type("input[type=password]", CLAVE);
  await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }).catch(() => null), p.click("button[type=submit]")]);
  await espera(500);
  return p;
}
async function campo(p, et) {
  const h = await p.evaluateHandle((t) => [...document.querySelectorAll("label")].find((l) => (l.querySelector("span")?.textContent ?? "").trim().replace(/\s*\*$/, "").startsWith(t))?.querySelector("input,select,textarea") ?? null, et);
  if (!h.asElement()) throw new Error(`campo «${et}» no encontrado`);
  return h.asElement();
}
async function escribir(p, et, v) { const e = await campo(p, et); await e.click({ clickCount: 3 }); await e.press("Backspace"); await e.type(String(v)); }
async function elegir(p, et, v) { const e = await campo(p, et); const val = await e.evaluate((s, t) => [...s.options].find((o) => o.value === t || o.textContent.includes(t))?.value ?? null, v); if (val === null) throw new Error(`«${v}» no está en ${et}`); await e.select(val); }
async function boton(p, t, fila) {
  const h = await p.evaluateHandle((txt, f) => {
    const raiz = f ? [...document.querySelectorAll("tr")].find((tr) => tr.textContent.includes(f)) : document;
    return raiz ? [...raiz.querySelectorAll("button")].find((x) => x.textContent.includes(txt) && !x.disabled) ?? null : null;
  }, t, fila);
  if (!h.asElement()) throw new Error(`botón «${t}»${fila ? ` en la fila ${fila}` : ""} no encontrado`);
  return h.asElement();
}
async function esperarTexto(p, re, ms = 20000) { const fin = Date.now() + ms; while (Date.now() < fin) { const t = await p.evaluate(() => document.body.innerText); if (re.test(t)) return t; await espera(250); } throw new Error(`no apareció ${re}`); }
const api = (p, r, o) => p.evaluate(async (ruta, op) => { const x = await fetch(ruta, { cache: "no-store", ...(op ?? {}) }); return { status: x.status, cuerpo: await x.json().catch(() => null) }; }, r, o);
const saldo = async (p, lote) => Number(((await api(p, "/api/inventario")).cuerpo?.datos ?? []).find((x) => x.lote === lote)?.stock_actual);
const foto = (p, n) => p.screenshot({ path: path.join(SALIDA, n + ".png"), fullPage: false });

async function segmento(tiempo, nombre, fn) {
  const t0 = Date.now();
  try { const obs = await fn(); segmentos.push({ tiempo, nombre, ok: true, obs, s: (Date.now() - t0) / 1000 }); console.log(`✔ ${tiempo} ${nombre} — ${obs}`); }
  catch (e) { segmentos.push({ tiempo, nombre, ok: false, obs: String(e.message || e), s: (Date.now() - t0) / 1000 }); console.log(`✘ ${tiempo} ${nombre} — ${e.message || e}`); }
}

console.log(`Ensayo de la demostración contra ${U}\n`);
const jefe = await sesion("jefeturno");
const polvorin = await sesion("polvorin");
const supervisor = await sesion("supervisor");
const admin = await sesion("admin");
// La pantalla de vale debe haberse abierto con red antes del segmento sin conexión.
await jefe.goto(U + "/vales", { waitUntil: "networkidle0" });
await jefe.evaluate(() => navigator.serviceWorker?.ready);

await segmento("0:00", "Acceso por rol", async () => {
  if (!jefe.url().endsWith("/vales")) throw new Error(`jefe aterrizó en ${jefe.url()}`);
  await foto(jefe, "s1_jefe");
  return "jefeturno en Nuevo vale; menú de su rol";
});
await segmento("0:40", "Registrar DEMO-0201", async () => {
  await jefe.goto(U + "/vales", { waitUntil: "networkidle0" });
  await escribir(jefe, "Número de vale", "DEMO-0201"); await elegir(jefe, "Turno", "DIA");
  await escribir(jefe, "Sector", "Sector Norte"); await escribir(jefe, "Labor", "GAL-120"); await escribir(jefe, "Nivel", "N-480");
  await elegir(jefe, "Explosivo", "EMULNOR 3000");
  const u = await (await campo(jefe, "Unidad")).evaluate((s) => [s.value, s.disabled]);
  if (u[0] !== "KG" || !u[1]) throw new Error(`unidad ${u}`);
  await escribir(jefe, "Cantidad", 150); await escribir(jefe, "Lote", "EMU-2611-A");
  await (await boton(jefe, "Guardar vale")).click();
  await esperarTexto(jefe, /DEMO-0201 guardado correctamente/);
  await foto(jefe, "s2_vale");
  return "guardado; unidad KG fijada por el catálogo";
});
await segmento("1:40", "Despacho y trazabilidad", async () => {
  const antes = await saldo(polvorin, "EMU-2611-A");
  await polvorin.goto(U + "/vales/lista", { waitUntil: "networkidle0" });
  await (await boton(polvorin, "Despachar", "DEMO-0201")).click();
  await esperarTexto(polvorin, /DEMO-0201 despachado correctamente/);
  const despues = await saldo(polvorin, "EMU-2611-A");
  if (antes - despues !== 150) throw new Error(`saldo ${antes} → ${despues}`);
  await polvorin.goto(U + "/inventario", { waitUntil: "networkidle0" });
  const t = await polvorin.evaluate(() => document.body.innerText);
  if (!/GAL-120 · N-480/.test(t)) throw new Error("el kárdex no muestra la labor");
  await polvorin.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await foto(polvorin, "s3_kardex");
  return `saldo ${antes} → ${despues} kg; kárdex con labor GAL-120 · N-480`;
});
await segmento("2:40", "Ajuste autorizado (AMEX)", async () => {
  await supervisor.goto(U + "/conciliacion", { waitUntil: "networkidle0" });
  await (await boton(supervisor, "Generar ajuste", "AMX-2611-B")).click();
  await esperarTexto(supervisor, /Ajuste de inventario generado|correctamente/);
  const c = ((await api(supervisor, "/api/conciliacion")).cuerpo?.datos ?? []).find((x) => x.lote === "AMX-2611-B" && x.estado === "AJUSTADA");
  if (!c) throw new Error("la conciliación no quedó AJUSTADA");
  if ((await saldo(supervisor, "AMX-2611-B")) !== Number(c.stock_fisico)) throw new Error("saldo distinto del conteo");
  await foto(supervisor, "s4_ajuste");
  return `ajustada; saldo = conteo físico (${c.stock_fisico} kg)`;
});
await segmento("3:30", "Sin Internet (DEMO-0202)", async () => {
  await jefe.goto(U + "/vales", { waitUntil: "networkidle0" });
  await jefe.setOfflineMode(true); await espera(400);
  await escribir(jefe, "Número de vale", "DEMO-0202"); await elegir(jefe, "Turno", "DIA"); await escribir(jefe, "Labor", "GAL-122");
  await elegir(jefe, "Explosivo", "AMEX"); await escribir(jefe, "Cantidad", 80); await escribir(jefe, "Lote", "AMX-2611-B");
  await (await boton(jefe, "Guardar vale")).click();
  await esperarTexto(jefe, /quedó guardado en esta tablet/);
  await foto(jefe, "s5_sin_conexion");
  await jefe.setOfflineMode(false); await jefe.evaluate(() => window.dispatchEvent(new Event("online")));
  const fin = Date.now() + 20000; let n = 0;
  while (Date.now() < fin && n === 0) { n = ((await api(jefe, "/api/vales")).cuerpo?.datos ?? []).filter((v) => v.numero_vale === "DEMO-0202").length; await espera(500); }
  if (n !== 1) throw new Error(`${n} vales DEMO-0202 en el servidor`);
  return "guardado en la tablet; al reconectar, 1 vale en el servidor";
});
await segmento("4:50", "Envío a la central (Databricks)", async () => {
  const r = await api(jefe, "/api/sincronizacion", { method: "POST" });
  await jefe.goto(U + "/vales/lista", { waitUntil: "networkidle0" }); await foto(jefe, "s6_envio");
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  return `estado ${r.cuerpo.estado}: ${r.cuerpo.vales_procesados} vales, ${r.cuerpo.movimientos_procesados} movimientos${r.cuerpo.estado === "OK" ? "" : " (use el plan de contingencia)"}`;
});
await segmento("5:50", "Panel y reporte", async () => {
  await supervisor.goto(U + "/", { waitUntil: "networkidle0" });
  const t = await esperarTexto(supervisor, /Datos operacionales|Datos sintéticos|Mezcla de datos|Sin datos de consumo|no están disponibles/, 40000);
  await foto(supervisor, "s7_panel");
  await supervisor.goto(U + "/reportes", { waitUntil: "networkidle0" }); await espera(1500); await foto(supervisor, "s7_reportes");
  return t.split("\n").find((l) => /Datos operacionales|Datos sintéticos|Mezcla de datos|Sin datos de consumo|no están disponibles/.test(l)).slice(0, 110);
});
await segmento("6:50", "Auditoría y administración", async () => {
  await supervisor.goto(U + "/auditoria", { waitUntil: "networkidle0" });
  const v = await api(supervisor, "/api/auditoria/verificar");
  await esperarTexto(supervisor, /evento\(s\) para los filtros/); await foto(supervisor, "s8_auditoria");
  const a = await api(admin, "/api/inventario");
  if (!v.cuerpo?.integra || a.status !== 403) throw new Error(`íntegra=${v.cuerpo?.integra}, admin inventario ${a.status}`);
  return `cadena íntegra (${v.cuerpo.eventos} eventos); admin recibe 403 en inventario`;
});
await b.close();

const ok = segmentos.filter((s) => s.ok).length;
fs.writeFileSync(path.join(SALIDA, "ensayo.md"), [`# Ensayo de la demostración — ${new Date().toLocaleString("es-CL")}`, "", `Resultado: ${ok}/${segmentos.length} segmentos conformes · errores de página: ${errores.length}`, "", "| Tiempo | Segmento | Resultado | Duración |", "|---|---|---|---|", ...segmentos.map((s) => `| ${s.tiempo} | ${s.nombre} | ${s.ok ? "✔" : "✘"} ${String(s.obs).replace(/\|/g, "/")} | ${s.s.toFixed(1)} s |`), ""].join("\n"));
console.log(`\n${ok}/${segmentos.length} segmentos conformes; errores de página: ${errores.length ? errores.join(" | ") : 0}. Capturas en ${SALIDA}`);
process.exit(ok === segmentos.length && !errores.length ? 0 : 1);
