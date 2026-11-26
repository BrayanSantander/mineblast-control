// Siembra los datos sintéticos de la demostración ES3 (scripts/demo/sembrar.ts).
//   npm run demo:datos                       → SQLite en ./data-demo (no toca data/mineblast.db)
//   MINEBLAST_DATA_DIR=otra/carpeta npm run demo:datos
//   DATABASE_URL=... MINEBLAST_DEMO_CONFIRMAR=1 npm run demo:datos   → PostgreSQL (base de demostración)
// Después:  MINEBLAST_DATA_DIR=./data-demo npm run dev
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const proyecto = path.join(aqui, "..", "..");

if (process.env.NODE_ENV === "production") {
  console.error("No se siembran datos de demostración con NODE_ENV=production.");
  process.exit(2);
}
if (process.env.DATABASE_URL && process.env.MINEBLAST_DEMO_CONFIRMAR !== "1") {
  console.error("DATABASE_URL está definida. Para sembrar en PostgreSQL use una base de DEMOSTRACIÓN y confírmelo con MINEBLAST_DEMO_CONFIRMAR=1.");
  process.exit(2);
}
const datos = process.env.DATABASE_URL ? undefined : path.resolve(process.env.MINEBLAST_DATA_DIR || path.join(proyecto, "data-demo"));
if (datos) fs.mkdirSync(datos, { recursive: true });

const req = createRequire(path.join(proyecto, "package.json"));
const { build } = req(process.env.ESBUILD_PATH || "esbuild");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mb-demo-"));
const salida = path.join(tmp, "sembrar.cjs");
await build({
  entryPoints: [path.join(aqui, "sembrar.ts")],
  bundle: true, platform: "node", format: "cjs", outfile: salida,
  external: ["better-sqlite3", "pg", "@databricks/sql", "next", "next/*"],
  alias: { "@": proyecto }, logLevel: "error",
});
const NODE_PATH = [path.join(proyecto, "node_modules"), process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
// Sin clave fija: la indicada en MINEBLAST_DEMO_CLAVE o una aleatoria que se muestra una sola vez.
const clave = process.env.MINEBLAST_DEMO_CLAVE || `Demo-${randomBytes(9).toString("base64url")}`;
if ([...clave].length < 12) { console.error("MINEBLAST_DEMO_CLAVE debe tener al menos 12 caracteres."); process.exit(2); }
const r = spawnSync(process.execPath, [salida], {
  stdio: "inherit",
  env: {
    ...process.env, NODE_PATH, NODE_ENV: process.env.NODE_ENV || "development",
    MINEBLAST_DEMO_CLAVE: clave, MINEBLAST_PASSWORD_INICIAL: clave, MINEBLAST_CUENTAS_PRUEBA: "1",
    ...(datos ? { MINEBLAST_DATA_DIR: datos } : {}),
  },
});
fs.rmSync(tmp, { recursive: true, force: true });
if (r.status === 0 && datos) console.log(`\nBase de demostración: ${datos}\nInicie la aplicación con:  MINEBLAST_DATA_DIR=${path.relative(proyecto, datos) || "."} npm run dev`);
if (r.status === 0 && !process.env.MINEBLAST_DEMO_CLAVE) {
  console.log(`\nClave de las cuentas de demostración (anótela; no se guarda ni se vuelve a mostrar): ${clave}`);
}
process.exit(r.status ?? 1);
