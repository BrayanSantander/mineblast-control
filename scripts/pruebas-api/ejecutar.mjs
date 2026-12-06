// Compila las pruebas de la API (PA01–PA37) con esbuild y las ejecuta con node --test.
//   npm run prueba:api                → SQLite temporal (no toca data/mineblast.db)
//   DATABASE_URL=... MINEBLAST_PRUEBAS_BD_DESECHABLE=1 npm run prueba:api → PostgreSQL de prueba
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const proyecto = path.join(aqui, "..", "..");
if (process.env.DATABASE_URL && process.env.MINEBLAST_PRUEBAS_BD_DESECHABLE !== "1") {
  console.error(
    "DATABASE_URL está definida. Las pruebas escriben datos: use solo una base DESECHABLE y confírmelo con MINEBLAST_PRUEBAS_BD_DESECHABLE=1."
  );
  process.exit(2);
}

const req = createRequire(path.join(proyecto, "package.json"));
const { build } = req(process.env.ESBUILD_PATH || "esbuild");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mb-api-"));
const salida = path.join(tmp, "api.test.cjs");
await build({
  entryPoints: [path.join(aqui, "api.test.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: salida,
  // next se resuelve desde node_modules del proyecto (no se empaqueta).
  external: ["better-sqlite3", "pg", "@databricks/sql", "next", "next/*"],
  alias: { "@": proyecto },
  logLevel: "error",
});

const datos = path.join(tmp, "datos");
fs.mkdirSync(datos);
const NODE_PATH = [path.join(proyecto, "node_modules"), process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
const env = {
  ...process.env,
  NODE_PATH,
  NODE_ENV: "test",
  MINEBLAST_DATA_DIR: datos,
  MINEBLAST_DATABRICKS_SIMULADO: "1",
  MINEBLAST_SESSION_SECRET: process.env.MINEBLAST_SESSION_SECRET || "secreto-de-prueba-api-0123456789abcdef0123",
  // Cada ejecución usa una clave aleatoria; no hay clave fija en el código.
  MINEBLAST_PASSWORD_INICIAL: `Prueba-${randomBytes(9).toString("base64url")}`,
  MINEBLAST_CUENTAS_PRUEBA: "1",
};
const reporte = process.argv.includes("--tap") ? "tap" : "spec";
const r = spawnSync(process.execPath, ["--test", `--test-reporter=${reporte}`, salida], { stdio: "inherit", cwd: tmp, env });
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(r.status ?? 1);
