/*
 * MineBlast Control · Respaldo diario de la base local (RPO ≤ 1 día)
 *
 *   node scripts/piloto/respaldo.mjs [--destino D:\respaldos-mineblast]
 *
 * Usa la copia en caliente de SQLite: se puede ejecutar con la aplicación
 * abierta. Deja data/respaldos/mineblast-AAAA-MM-DD_HHMM.db y verifica la copia.
 * Para restaurar: detener la aplicación y copiar el respaldo como data/mineblast.db.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(path.join(process.cwd(), "package.json"));
const Database = require("better-sqlite3");
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const destino = arg("destino", path.join(process.cwd(), "data", "respaldos"));
fs.mkdirSync(destino, { recursive: true });
const ahora = new Date();
const p2 = (n) => String(n).padStart(2, "0");
const nombre = `mineblast-${ahora.getFullYear()}-${p2(ahora.getMonth() + 1)}-${p2(ahora.getDate())}_${p2(ahora.getHours())}${p2(ahora.getMinutes())}.db`;
const archivo = path.join(destino, nombre);
const db = new Database(path.join(process.cwd(), "data", "mineblast.db"), { readonly: true, fileMustExist: true });
await db.backup(archivo);
db.close();
const copia = new Database(archivo, { readonly: true });
const ok = copia.pragma("integrity_check", { simple: true });
const tablaVales = copia.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('vale', 'vales') ORDER BY name").get()?.name ?? "vale";
const vales = copia.prepare(`SELECT COUNT(*) n FROM ${tablaVales}`).get().n;
copia.close();
console.log(`Respaldo ${archivo} · integridad: ${ok} · vales: ${vales}`);
if (ok !== "ok") process.exit(1);
