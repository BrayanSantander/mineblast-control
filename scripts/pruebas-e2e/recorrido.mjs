/*
 * MineBlast Control · Recorrido de extremo a extremo en navegador (E01–E18)
 *
 * Recorre las pantallas reales con Chrome (Puppeteer), por rol, como lo haría
 * una persona: escribe en los campos por su etiqueta, confirma diálogos y lee
 * los mensajes. Incluye la prueba sin conexión con el navegador realmente
 * desconectado (modo offline de Chrome) y la recuperación al reconectar.
 *
 * Requisitos:
 *   - La aplicación corriendo en modo desarrollo con una base NUEVA (cuentas
 *     de demostración con su clave inicial), por ejemplo:
 *       MINEBLAST_DATA_DIR=./data-e2e npm run dev
 *   - Puppeteer sin tocar package-lock:  npm install --no-save puppeteer
 *
 * Uso:
 *   node scripts/pruebas-e2e/recorrido.mjs [--url http://localhost:3000] --clave <clave> [--visible]
 *
 * Deja capturas y un resumen en scripts/pruebas-e2e/resultados/<fecha-hora>/.
 * Escribe datos de prueba (prefijo E2E-): no lo ejecute contra una base real.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => {
  const i = process.argv.indexOf("--" + n);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : d;
};
const URL_BASE = (arg("url", process.env.E2E_URL || "http://localhost:3000") || "").replace(/\/$/, "");
const CLAVE = arg("clave", process.env.E2E_CLAVE);
if (!CLAVE) { console.error("Indique la clave de las cuentas: --clave ... o E2E_CLAVE."); process.exit(2); }
const VISIBLE = process.argv.includes("--visible");

const require = createRequire(path.join(AQUI, "..", "..", "package.json"));
let puppeteer;
try {
  puppeteer = require(process.env.PUPPETEER_PATH || "puppeteer");
} catch {
  console.error("Falta Puppeteer. Instálelo sin modificar package-lock:  npm install --no-save puppeteer");
  process.exit(2);
}

const sello = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const SALIDA = path.join(AQUI, "resultados", sello);
fs.mkdirSync(SALIDA, { recursive: true });
const SUF = Date.now().toString(36).toUpperCase().slice(-5);
const LOTE = `E2E-${SUF}`;
const HOY = new Date().toLocaleDateString("en-CA");

const resultados = [];
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const navegador = await puppeteer.launch({
  headless: !VISIBLE,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

/* ------------------------------------------------------------------ */
/* Ayudas                                                               */
/* ------------------------------------------------------------------ */
const paginas = [];
async function nuevaSesion(usuario) {
  const ctx = await navegador.createBrowserContext();
  const page = await ctx.newPage();
  paginas.push(page);
  await page.setViewport({ width: 1366, height: 900 });
  page.errores = [];
  page.on("pageerror", (e) => page.errores.push(e.message));
  page.dialogos = [];
  page.respuestaPrompt = "";
  page.on("dialog", async (d) => {
    page.dialogos.push(d.message());
    await d.accept(d.type() === "prompt" ? page.respuestaPrompt : undefined);
  });
  if (usuario) await ingresar(page, usuario);
  return page;
}

async function ingresar(page, usuario, clave = CLAVE) {
  await page.goto(URL_BASE + "/login", { waitUntil: "networkidle0" });
  await page.waitForSelector("input[type=password]");
  const usuarioInput = await page.$("input:not([type=password]):not([type=checkbox])");
  await usuarioInput.click({ clickCount: 3 });
  await usuarioInput.type(usuario);
  await page.type("input[type=password]", clave);
  await Promise.all([
    page.waitForNavigation({ waitUntil: "networkidle0", timeout: 20000 }).catch(() => null),
    page.click("button[type=submit]"),
  ]);
  await espera(400);
}

/* Campo por el texto de su etiqueta (los formularios usan <label><span>Texto</span><input/></label>). */
async function campo(page, etiqueta, indice = 0) {
  const h = await page.evaluateHandle(
    (et, i) => {
      const labels = [...document.querySelectorAll("label")].filter((l) =>
        (l.querySelector("span")?.textContent ?? l.textContent).trim().replace(/\s*\*$/, "").startsWith(et)
      );
      return labels[i]?.querySelector("input, select, textarea") ?? null;
    },
    etiqueta,
    indice
  );
  const el = h.asElement();
  if (!el) throw new Error(`No se encontró el campo «${etiqueta}»`);
  return el;
}
async function escribir(page, etiqueta, valor, indice = 0) {
  const el = await campo(page, etiqueta, indice);
  await el.click({ clickCount: 3 });
  await el.press("Backspace");
  await el.type(String(valor));
}
async function elegir(page, etiqueta, valorOTexto, indice = 0) {
  const el = await campo(page, etiqueta, indice);
  const valor = await el.evaluate((s, t) => {
    const o = [...s.options].find((x) => x.value === t || x.textContent.includes(t));
    return o ? o.value : null;
  }, valorOTexto);
  if (valor === null) throw new Error(`La lista «${etiqueta}» no tiene «${valorOTexto}»`);
  await el.select(valor);
}
async function botonConTexto(page, texto) {
  const h = await page.evaluateHandle((t) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim().includes(t) && !b.disabled) ?? null, texto);
  const el = h.asElement();
  if (!el) throw new Error(`No se encontró el botón «${texto}»`);
  return el;
}
const texto = (page) => page.evaluate(() => document.body.innerText);
async function esperarTexto(page, patron, ms = 15000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    const t = await texto(page);
    if (patron.test(t)) return t;
    await espera(250);
  }
  throw new Error(`No apareció el texto ${patron}`);
}
async function api(page, ruta, opciones) {
  return page.evaluate(
    async (r, o) => {
      const res = await fetch(r, { cache: "no-store", ...(o ?? {}) });
      let cuerpo = null;
      try { cuerpo = await res.json(); } catch { /* sin cuerpo */ }
      return { status: res.status, cuerpo };
    },
    ruta,
    opciones
  );
}
async function captura(page, nombre) {
  const f = `${nombre}.png`;
  await page.screenshot({ path: path.join(SALIDA, f), fullPage: true });
  return f;
}
async function prueba(id, nombre, esperado, fn) {
  const t0 = Date.now();
  try {
    const { observado, evidencia } = await fn();
    resultados.push({ id, nombre, esperado, observado, veredicto: "APROBADA", evidencia, ms: Date.now() - t0 });
    console.log(`✔ ${id} ${nombre} — ${observado}`);
  } catch (e) {
    resultados.push({ id, nombre, esperado, observado: String(e.message || e).slice(0, 300), veredicto: "FALLIDA", evidencia: "", ms: Date.now() - t0 });
    console.log(`✘ ${id} ${nombre} — ${e.message || e}`);
    // Una prueba fallida no debe arrastrar a las siguientes: se restablece la red en todas las ventanas.
    await Promise.all(paginas.map((pg) => pg.setOfflineMode(false).catch(() => null)));
  }
}

console.log(`MineBlast Control · recorrido E2E contra ${URL_BASE} · lote ${LOTE}\n`);

/* ------------------------------------------------------------------ */
/* Recorrido                                                            */
/* ------------------------------------------------------------------ */
const anonimo = await nuevaSesion();
await prueba("E01", "Clave incorrecta: no ingresa y explica el error", "Sigue en /login con mensaje de error", async () => {
  await ingresar(anonimo, "jefeturno", "clave-incorrecta-123");
  const t = await esperarTexto(anonimo, /incorrect/i);
  if (!anonimo.url().includes("/login")) throw new Error("Salió de /login con clave incorrecta");
  return { observado: t.match(/[^\n]*incorrect[^\n]*/i)[0].slice(0, 80), evidencia: await captura(anonimo, "E01_clave_incorrecta") };
});

const jefe = await nuevaSesion("jefeturno");
await prueba("E02", "Jefe de turno: ingresa a Nuevo vale y su menú no muestra administración ni auditoría", "Aterriza en /vales; sin Usuarios ni Auditoría", async () => {
  if (!jefe.url().endsWith("/vales")) throw new Error(`Aterrizó en ${jefe.url()}`);
  const t = await texto(jefe);
  if (/Usuarios|Auditoría/.test(t.split("\n").slice(0, 40).join(" "))) throw new Error("El menú muestra módulos de otro rol");
  return { observado: "Aterriza en /vales; menú de su rol", evidencia: await captura(jefe, "E02_jefe_inicio") };
});

await prueba("E03", "Control de acceso en el servidor: el jefe no obtiene datos de administración ni de auditoría", "403 en /api/admin/usuarios y /api/auditoria", async () => {
  const a = await api(jefe, "/api/admin/usuarios");
  const b = await api(jefe, "/api/auditoria");
  if (a.status !== 403 || b.status !== 403) throw new Error(`admin ${a.status}, auditoría ${b.status}`);
  await jefe.goto(URL_BASE + "/administracion/usuarios", { waitUntil: "networkidle0" });
  return { observado: `admin ${a.status}, auditoría ${b.status}; pantalla ${new URL(jefe.url()).pathname}`, evidencia: await captura(jefe, "E03_jefe_url_admin") };
});

const polvorin = await nuevaSesion("polvorin");
await prueba("E04", "Polvorín: ingreso de un lote nuevo; la unidad la fija el catálogo", "Movimiento registrado; unidad KG bloqueada; stock 500", async () => {
  await polvorin.goto(URL_BASE + "/inventario", { waitUntil: "networkidle0" });
  await elegir(polvorin, "Tipo de movimiento", "REABASTECIMIENTO");
  await elegir(polvorin, "Explosivo", "EMULNOR 3000");
  const unidad = await campo(polvorin, "Unidad");
  const [u, bloqueada] = await unidad.evaluate((s) => [s.value, s.disabled]);
  if (u !== "KG" || !bloqueada) throw new Error(`Unidad ${u}, bloqueada=${bloqueada}`);
  await escribir(polvorin, "Cantidad", 500);
  await escribir(polvorin, "Lote", LOTE);
  await escribir(polvorin, "Proveedor", "Proveedor E2E S.A.");
  await (await botonConTexto(polvorin, "Registrar movimiento")).click();
  await esperarTexto(polvorin, /Stock actual: 500/);
  return { observado: "Stock actual: 500 KG", evidencia: await captura(polvorin, "E04_reabastecimiento") };
});

const NUM = `E2E-${SUF}-1`;
async function crearVale(page, numero, cantidad) {
  await page.goto(URL_BASE + "/vales", { waitUntil: "networkidle0" });
  await escribir(page, "Número de vale", numero);
  await elegir(page, "Turno", "DIA");
  await escribir(page, "Sector", "Sector Norte");
  await escribir(page, "Labor", "Galería E2E");
  await escribir(page, "Nivel", "N-480");
  await elegir(page, "Explosivo", "EMULNOR 3000");
  await escribir(page, "Cantidad", cantidad);
  await escribir(page, "Lote", LOTE);
  await (await botonConTexto(page, "Guardar vale")).click();
}
await prueba("E05", "Jefe de turno: registra un vale con turno, labor, explosivo, cantidad y lote", "Vale guardado", async () => {
  await crearVale(jefe, NUM, 120);
  const t = await esperarTexto(jefe, /guardado correctamente|Sin conexión/);
  if (!/guardado correctamente/.test(t)) throw new Error("El vale no se guardó en el servidor");
  return { observado: `Vale ${NUM} guardado`, evidencia: await captura(jefe, "E05_vale_creado") };
});

await prueba("E06", "Polvorín: despacha el vale con confirmación; el stock baja y el kárdex muestra lote, responsable y labor", "Despacho 201; stock 380; kárdex con labor", async () => {
  await polvorin.goto(URL_BASE + "/vales/lista", { waitUntil: "networkidle0" });
  const fila = await polvorin.evaluateHandle((n) => [...document.querySelectorAll("tr")].find((tr) => tr.textContent.includes(n)), NUM);
  const btn = await fila.asElement().evaluateHandle((tr) => [...tr.querySelectorAll("button")].find((b) => b.textContent.includes("Despachar")));
  await btn.asElement().click();
  await esperarTexto(polvorin, /despachado correctamente/);
  if (!polvorin.dialogos.some((d) => d.includes(NUM))) throw new Error("No pidió confirmación");
  const ev1 = await captura(polvorin, "E06a_despacho");
  await polvorin.goto(URL_BASE + "/inventario", { waitUntil: "networkidle0" });
  const t = await texto(polvorin);
  const filaInv = t.split("\n").find((l) => l.includes(LOTE) && /380/.test(l));
  if (!filaInv) throw new Error("El inventario no muestra 380 para el lote");
  const movs = (await api(polvorin, "/api/movimientos")).cuerpo.datos.filter((m) => m.lote === LOTE && m.tipo_movimiento === "DESPACHO");
  if (movs.length !== 1 || movs[0].labor !== "GALERÍA E2E" || !movs[0].responsable) throw new Error(`Kárdex: ${JSON.stringify(movs)}`);
  return { observado: `Stock 380 KG; despacho por ${movs[0].responsable} a ${movs[0].labor} · ${movs[0].nivel}`, evidencia: `${ev1}, ${await captura(polvorin, "E06b_inventario_kardex")}` };
});

await prueba("E07", "Conciliación con diferencia (polvorín) y ajuste autorizado por el supervisor", "Estado DIFERENCIA; ajuste deja el stock en 375", async () => {
  await polvorin.goto(URL_BASE + "/conciliacion", { waitUntil: "networkidle0" });
  await elegir(polvorin, "Producto / lote", LOTE);
  await escribir(polvorin, "Stock físico", 375);
  await escribir(polvorin, "Observación", "Conteo semanal E2E");
  await (await botonConTexto(polvorin, "Registrar conciliación")).click();
  await esperarTexto(polvorin, /registrada|Diferencia|DIFERENCIA/);
  const ev1 = await captura(polvorin, "E07a_conciliacion");
  const sup = await nuevaSesion("supervisor");
  await sup.goto(URL_BASE + "/conciliacion", { waitUntil: "networkidle0" });
  await (await botonConTexto(sup, "Generar ajuste")).click();
  await esperarTexto(sup, /Ajuste|ajuste generado|correctamente/);
  await espera(800);
  const inv = (await api(sup, "/api/inventario")).cuerpo.datos.find((x) => x.lote === LOTE);
  if (Number(inv?.stock_actual) !== 375) throw new Error(`Stock ${inv?.stock_actual}`);
  const ev2 = await captura(sup, "E07b_ajuste_supervisor");
  await sup.browserContext().close();
  return { observado: "Diferencia −5 KG; ajuste de salida; stock 375", evidencia: `${ev1}, ${ev2}` };
});

const NUM_OFF = `E2E-${SUF}-OFF`;
await prueba("E08", "Sin conexión real: el vale queda en la tablet, sobrevive a recargar la página y se envía una sola vez al reconectar", "Pendiente local → enviado; 1 solo vale en el servidor", async () => {
  // La página debe haberse abierto con red para que el service worker la guarde.
  await jefe.goto(URL_BASE + "/vales", { waitUntil: "networkidle0" });
  await jefe.evaluate(() => navigator.serviceWorker?.ready);
  await espera(1500);
  await jefe.reload({ waitUntil: "networkidle0" }); // ahora controlada por el service worker
  await jefe.setOfflineMode(true);
  await espera(500);
  await crearVale(jefe, NUM_OFF, 15).catch((e) => {
    throw new Error(`${e.message}. Sin red, la pantalla no cargó desde el service worker: ¿la app corre con «npm run dev»? ` +
      "El modo sin conexión se prueba con la versión compilada (npm run build y npm run start).");
  });
  await esperarTexto(jefe, /quedó guardado en esta tablet/);
  const ev1 = await captura(jefe, "E08a_sin_conexion_guardado");
  await jefe.reload({ waitUntil: "domcontentloaded" }).catch(() => null);
  await espera(2500);
  const pendientes = await jefe.evaluate(
    () => new Promise((ok) => { const r = indexedDB.open("mineblast-offline", 1); r.onsuccess = () => { const q = r.result.transaction("pendientes").objectStore("pendientes").getAll(); q.onsuccess = () => ok(q.result.map((x) => x.cuerpo.numero_vale)); }; r.onerror = () => ok(["error"]); })
  );
  if (!pendientes.includes(NUM_OFF)) throw new Error(`Tras recargar sin red, la cola tiene: ${JSON.stringify(pendientes)}`);
  const ev2 = await captura(jefe, "E08b_recarga_sin_conexion");
  await jefe.setOfflineMode(false);
  await jefe.evaluate(() => window.dispatchEvent(new Event("online")));
  const fin = Date.now() + 20000;
  let enServidor = [];
  while (Date.now() < fin) {
    enServidor = ((await api(jefe, "/api/vales")).cuerpo?.datos ?? []).filter((v) => v.numero_vale === NUM_OFF);
    if (enServidor.length) break;
    await espera(500);
  }
  if (enServidor.length !== 1) throw new Error(`En el servidor hay ${enServidor.length} vales ${NUM_OFF}`);
  await espera(800);
  const quedan = await jefe.evaluate(
    () => new Promise((ok) => { const r = indexedDB.open("mineblast-offline", 1); r.onsuccess = () => { const q = r.result.transaction("pendientes").objectStore("pendientes").getAll(); q.onsuccess = () => ok(q.result.length); }; })
  );
  return { observado: `Guardado local, ${pendientes.length} pendiente(s) tras recargar sin red; al reconectar: 1 vale en el servidor, ${quedan} en la cola`, evidencia: `${ev1}, ${ev2}, ${await captura(jefe, "E08c_reconectado")}` };
});

await prueba("E09", "Reenvío repetido del mismo vale no duplica (idempotencia por UUID)", "200 duplicado; sigue 1 vale", async () => {
  const v = ((await api(jefe, "/api/vales")).cuerpo.datos ?? []).find((x) => x.numero_vale === NUM_OFF);
  const r = await api(jefe, "/api/vales", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ registro_uuid: v.registro_uuid, numero_vale: NUM_OFF, fecha_vale: HOY, turno: "DIA", labor: "Galería E2E", detalle: [{ explosivo: "EMULNOR 3000", cantidad: 15, lote: LOTE }] }),
  });
  const n = ((await api(jefe, "/api/vales")).cuerpo.datos ?? []).filter((x) => x.numero_vale === NUM_OFF).length;
  if (r.status !== 200 || !r.cuerpo?.duplicado || n !== 1) throw new Error(`status ${r.status}, vales ${n}`);
  return { observado: `HTTP 200 duplicado=true; ${n} vale`, evidencia: "" };
});

await prueba("E10", "Jefe de turno: anula un vale pendiente con motivo; queda en el historial como Anulado", "Estado ANULADO y evento en auditoría", async () => {
  jefe.respuestaPrompt = "Cambio de diagrama de disparo";
  await jefe.goto(URL_BASE + "/vales/lista", { waitUntil: "networkidle0" });
  const fila = await jefe.evaluateHandle((n) => [...document.querySelectorAll("tr")].find((tr) => tr.textContent.includes(n)), NUM_OFF);
  const btn = await fila.asElement().evaluateHandle((tr) => [...tr.querySelectorAll("button")].find((b) => b.textContent.includes("Anular")));
  if (!btn.asElement()) throw new Error("No aparece el botón Anular para su vale pendiente");
  await btn.asElement().click();
  await esperarTexto(jefe, /anulado/i);
  const v = ((await api(jefe, "/api/vales")).cuerpo.datos ?? []).find((x) => x.numero_vale === NUM_OFF);
  if (v.estado !== "ANULADO") throw new Error(`Estado ${v.estado}`);
  return { observado: "Vale anulado con motivo; sigue visible como Anulado", evidencia: await captura(jefe, "E10_vale_anulado") };
});

await prueba("E11", "Envío a la central (Databricks): informa el resultado real y no marca enviado lo que no llegó", "Estado OK, PARCIAL o SIN_CONEXION coherente con los pendientes", async () => {
  await jefe.goto(URL_BASE + "/vales/lista", { waitUntil: "networkidle0" });
  const r = await api(jefe, "/api/sincronizacion", { method: "POST" });
  const despues = (await api(jefe, "/api/sincronizacion")).cuerpo;
  const pend = despues.vales.pendientes + despues.movimientos.pendientes + despues.conciliaciones.pendientes;
  const coherente = (r.cuerpo.estado === "OK" && pend === 0) || (r.cuerpo.estado !== "OK" && pend > 0);
  if (r.status !== 200 || !coherente) throw new Error(`HTTP ${r.status}, estado ${r.cuerpo?.estado}, pendientes ${pend}`);
  await jefe.reload({ waitUntil: "networkidle0" });
  return { observado: `Estado ${r.cuerpo.estado}; pendientes después: ${pend}`, evidencia: await captura(jefe, "E11_envio_central") };
});

const supervisor = await nuevaSesion("supervisor");
await prueba("E12", "Supervisor: panel analítico con origen del dato, o aviso claro si Databricks no responde", "Aviso de origen (sintético/operacional) o aviso de indisponibilidad", async () => {
  await supervisor.goto(URL_BASE + "/", { waitUntil: "networkidle0" });
  const t = await esperarTexto(supervisor, /Datos operacionales|Datos sintéticos|Mezcla de datos|Sin datos de consumo|no están disponibles/, 30000);
  const linea = t.split("\n").find((l) => /Datos operacionales|Datos sintéticos|Mezcla de datos|Sin datos de consumo|no están disponibles/.test(l));
  return { observado: linea.slice(0, 140), evidencia: await captura(supervisor, "E12_panel") };
});

await prueba("E13", "Supervisor: auditoría con los eventos del recorrido y cadena íntegra", "Eventos de vale, despacho y ajuste; cadena íntegra", async () => {
  await supervisor.goto(URL_BASE + "/auditoria", { waitUntil: "networkidle0" });
  const t = await esperarTexto(supervisor, /evento\(s\) para los filtros/);
  const v = await api(supervisor, "/api/auditoria/verificar");
  // La pantalla muestra las acciones en lenguaje del negocio (lib/textos.ts).
  const hay = ["Despacho de vale", "Ajuste de inventario", "Anulación de vale", "Registro de vale"].filter((a) => t.includes(a));
  if (!v.cuerpo?.integra || hay.length < 4) throw new Error(`íntegra=${v.cuerpo?.integra}; eventos visibles: ${hay}`);
  return { observado: `Cadena íntegra (${v.cuerpo.eventos ?? "?"} eventos); visibles: ${hay.join(", ")}`, evidencia: await captura(supervisor, "E13_auditoria") };
});

const admin = await nuevaSesion("admin");
await prueba("E14", "Administrador: gestiona cuentas pero no tiene privilegios sobre explosivos", "Ve usuarios; 403 en inventario y movimientos", async () => {
  await admin.goto(URL_BASE + "/administracion/usuarios", { waitUntil: "networkidle0" });
  await esperarTexto(admin, /jefeturno/);
  const a = await api(admin, "/api/inventario");
  const b = await api(admin, "/api/movimientos", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  if (a.status !== 403 || b.status !== 403) throw new Error(`inventario ${a.status}, movimientos ${b.status}`);
  return { observado: `Lista de cuentas visible; inventario ${a.status}, movimientos ${b.status}`, evidencia: await captura(admin, "E14_admin") };
});

await prueba("E16", "Tablet vertical (800×1280): formulario de vale y lista sin desborde horizontal", "Ancho del documento ≤ ancho de pantalla", async () => {
  const t = await nuevaSesion("jefeturno");
  await t.setViewport({ width: 800, height: 1280, isMobile: true, hasTouch: true });
  const medidas = [];
  for (const ruta of ["/vales", "/vales/lista", "/inventario"]) {
    await t.goto(URL_BASE + ruta, { waitUntil: "networkidle0" });
    await espera(300);
    const m = await t.evaluate(() => ({ doc: document.documentElement.scrollWidth, vista: window.innerWidth }));
    medidas.push(`${ruta} ${m.doc}/${m.vista}`);
    if (m.doc > m.vista + 1) throw new Error(`Desborde en ${ruta}: ${m.doc}px > ${m.vista}px`);
  }
  await t.goto(URL_BASE + "/vales", { waitUntil: "networkidle0" });
  const ev = await captura(t, "E16_tablet_vale");
  await t.browserContext().close();
  return { observado: medidas.join("; "), evidencia: ev };
});

await prueba("E17", "Ingreso solo con teclado (Tab y Enter)", "Ingresa sin usar el mouse", async () => {
  const k = await nuevaSesion();
  await k.goto(URL_BASE + "/login", { waitUntil: "networkidle0" });
  await k.focus("input:not([type=password]):not([type=checkbox])");
  await k.keyboard.type("polvorin");
  await k.keyboard.press("Tab");
  // El enlace «¿Olvidaste tu contraseña?» puede estar antes del campo de clave en el orden de tabulación.
  for (let i = 0; i < 3 && !(await k.evaluate(() => document.activeElement?.getAttribute("type") === "password")); i++) await k.keyboard.press("Tab");
  if (!(await k.evaluate(() => document.activeElement?.getAttribute("type") === "password"))) throw new Error("Tab no llega al campo de contraseña");
  await k.keyboard.type(CLAVE);
  await Promise.all([k.waitForNavigation({ waitUntil: "networkidle0", timeout: 20000 }).catch(() => null), k.keyboard.press("Enter")]);
  await espera(400);
  if (new URL(k.url()).pathname === "/login") throw new Error("No ingresó con Enter");
  const ruta = new URL(k.url()).pathname;
  await k.browserContext().close();
  return { observado: `Ingresó con teclado y aterrizó en ${ruta}`, evidencia: "" };
});

await prueba("E18", "Despacho sin señal: no se registra y la pantalla lo explica (el saldo se confirma en el servidor)", "Mensaje «Sin conexión»; el vale sigue pendiente", async () => {
  const num = `E2E-${SUF}-P`;
  const v = await api(jefe, "/api/vales", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ numero_vale: num, fecha_vale: HOY, turno: "NOCHE", labor: "Galería E2E", detalle: [{ explosivo: "EMULNOR 3000", cantidad: 5, lote: LOTE }] }) });
  if (v.status !== 201) throw new Error(`no se creó el vale: ${v.status}`);
  await polvorin.goto(URL_BASE + "/vales/lista", { waitUntil: "networkidle0" });
  await polvorin.setOfflineMode(true);
  const fila = await polvorin.evaluateHandle((n) => [...document.querySelectorAll("tr")].find((tr) => tr.textContent.includes(n)), num);
  const btn = await fila.asElement().evaluateHandle((tr) => [...tr.querySelectorAll("button")].find((b) => b.textContent.includes("Despachar")));
  await btn.asElement().click();
  const t = await esperarTexto(polvorin, /Sin conexión: el despacho/);
  const ev = await captura(polvorin, "E18_despacho_sin_senal");
  await polvorin.setOfflineMode(false);
  const estadoVale = ((await api(polvorin, "/api/vales")).cuerpo.datos ?? []).find((x) => x.numero_vale === num)?.estado;
  if (estadoVale !== "PENDIENTE") throw new Error(`estado ${estadoVale}`);
  return { observado: t.split("\n").find((l) => l.includes("Sin conexión: el despacho")).slice(0, 110) + " · vale PENDIENTE", evidencia: ev };
});

await prueba("E15", "Sin errores de JavaScript en las pantallas recorridas", "0 errores de página", async () => {
  const todos = [anonimo, jefe, polvorin, supervisor, admin].flatMap((p) => p.errores);
  if (todos.length) throw new Error(todos.slice(0, 3).join(" | "));
  return { observado: "0 errores", evidencia: "" };
});

await navegador.close();

const n = (v) => resultados.filter((r) => r.veredicto === v).length;
fs.writeFileSync(path.join(SALIDA, "resumen.json"), JSON.stringify({ url: URL_BASE, ejecutado: new Date().toISOString(), lote: LOTE, resultados }, null, 2));
fs.writeFileSync(
  path.join(SALIDA, "resumen.md"),
  [
    `# Recorrido E2E — ${new Date().toLocaleString("es-CL")}`,
    ``,
    `- Aplicación: ${URL_BASE} · lote de prueba ${LOTE}`,
    `- Resultado: **${n("APROBADA")} aprobadas, ${n("FALLIDA")} fallidas** de ${resultados.length}`,
    ``,
    `| ID | Prueba | Esperado | Observado | Veredicto | Evidencia |`,
    `|---|---|---|---|---|---|`,
    ...resultados.map((r) => `| ${r.id} | ${r.nombre} | ${r.esperado} | ${String(r.observado).replace(/\|/g, "/")} | ${r.veredicto} | ${r.evidencia} |`),
    ``,
  ].join("\n")
);
console.log(`\n${n("APROBADA")}/${resultados.length} aprobadas. Resultados en ${SALIDA}`);
process.exit(n("FALLIDA") ? 1 : 0);
