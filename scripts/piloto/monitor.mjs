/*
 * MineBlast Control · Monitor de disponibilidad del piloto (SLA ≥ 95 %)
 *
 * Consulta la aplicación cada 5 minutos y registra si respondió y en cuánto
 * tiempo. Déjelo corriendo en el mismo equipo durante los 7 días del piloto.
 *
 *   node scripts/piloto/monitor.mjs [--url http://localhost:3000] [--cada 300]
 *
 * Registro: data/piloto/disponibilidad.jsonl (una línea por consulta).
 * Si el equipo se apaga, ese tiempo NO queda registrado como caída: por eso
 * el cálculo usa la ventana del turno y cuenta los intervalos sin registro.
 */
import fs from "node:fs";
import path from "node:path";

const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const URL_BASE = arg("url", "http://localhost:3000");
const CADA = Number(arg("cada", "300")) * 1000;
const dir = path.join(process.cwd(), "data", "piloto");
fs.mkdirSync(dir, { recursive: true });
const archivo = path.join(dir, "disponibilidad.jsonl");

async function sondear() {
  const t0 = performance.now();
  let ok = false, status = 0, error = null;
  try {
    const ctrl = AbortSignal.timeout(10_000);
    const r = await fetch(URL_BASE + "/login", { signal: ctrl, cache: "no-store" });
    status = r.status; ok = r.status < 500;
  } catch (e) { error = String(e?.message || e); }
  const linea = { ts: new Date().toISOString(), ok, status, ms: Math.round(performance.now() - t0), error };
  fs.appendFileSync(archivo, JSON.stringify(linea) + "\n");
  console.log(`${linea.ts} ${ok ? "OK " : "CAÍDA"} ${status} ${linea.ms} ms${error ? " " + error : ""}`);
}
console.log(`Monitor de disponibilidad → ${archivo} (cada ${CADA / 1000} s). Ctrl+C para detener.`);
await sondear();
setInterval(sondear, CADA);
