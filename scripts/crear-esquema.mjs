/*
 * Crea o actualiza el esquema de la base operacional con el código de la
 * aplicación (lib/esquema.ts) sin levantar el servidor.
 *   DATABASE_URL=postgres://usuario_maestro:...@host:5432/mineblast?sslmode=require npm run db:esquema
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
// fileURLToPath: funciona en Windows aunque la carpeta tenga espacios o paréntesis.
const proyecto = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const esbuild = require(process.env.ESBUILD_PATH || "esbuild");
// El paquete temporal va dentro del proyecto (node_modules/.cache): así Node encuentra pg y better-sqlite3
// en el node_modules del proyecto. En la carpeta temporal del sistema no los encontraría.
const carpeta = path.join(proyecto, "node_modules", ".cache", "mineblast");
fs.mkdirSync(carpeta, { recursive: true });
const salida = path.join(carpeta, "esquema.cjs");
await esbuild.build({
  stdin: { contents: `import db from "@/lib/db"; module.exports = async () => { const r = await db.ping(); await db.cerrar(); return r; };`, resolveDir: proyecto, loader: "ts" },
  bundle: true, platform: "node", format: "cjs", outfile: salida,
  external: ["better-sqlite3", "pg", "@databricks/sql"], alias: { "@": proyecto }, logLevel: "error",
});
try {
  await require(salida)();
} finally {
  fs.rmSync(salida, { force: true });
}
console.log(`Esquema listo en ${process.env.DATABASE_URL ? "PostgreSQL" : "SQLite (data/mineblast.db)"}.`);
