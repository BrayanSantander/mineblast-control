/*
 * MineBlast Control — migración de la base local SQLite a PostgreSQL (Amazon RDS).
 *
 * Uso (desde la carpeta del proyecto, con la red hacia RDS habilitada):
 *
 *   DATABASE_URL="postgres://usuario:clave@host:5432/mineblast?sslmode=require" \
 *     node scripts/migrar-sqlite-a-postgres.mjs [ruta/a/mineblast.db] [--verificar]
 *
 * Qué hace:
 *   1. Copia la base SQLite a una carpeta temporal y la abre con el código de
 *      la aplicación: si es una base v11, la convierte al modelo v2 (la base
 *      original NO se modifica).
 *   2. Crea el esquema v2 en PostgreSQL con el mismo código (lib/esquema.ts).
 *   3. Vacía los catálogos sembrados en el destino y copia las 21 tablas del
 *      modelo v2 (salvo las sesiones) en orden de llaves foráneas, conservando
 *      los id, dentro de UNA transacción (todo o nada). La auditoría se
 *      vuelve a sellar en el destino en el mismo orden, así que su cadena
 *      SHA-256 queda idéntica.
 *   4. Ajusta las secuencias de id y compara el número de filas de cada tabla.
 *
 * Se niega a ejecutar si el destino ya tiene datos operacionales o auditoría
 * (para no mezclar bases). Las sesiones no se migran: en la nube todos
 * ingresan de nuevo. Las cuentas se copian con sus contraseñas (hash scrypt).
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const proyecto = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const archivo = path.resolve(process.argv.find((a, i) => i > 1 && !a.startsWith("--")) ?? path.join(proyecto, "data", "mineblast.db"));
const soloVerificar = process.argv.includes("--verificar");

if (!process.env.DATABASE_URL) {
  console.error("Falta DATABASE_URL (cadena de conexión a PostgreSQL).");
  process.exit(1);
}
if (!fs.existsSync(archivo)) {
  console.error(`No existe la base SQLite: ${archivo}`);
  process.exit(1);
}

/* Orden respetando llaves foráneas (lib/esquema.ts, TABLAS_V2, sin "sesion"). */
const TABLAS = [
  "rol", "permiso", "rol_permiso", "usuario", "solicitud_acceso",
  "unidad_medida", "familia_explosivo", "explosivo", "proveedor", "lote", "existencia",
  "sector", "labor", "turno", "tipo_movimiento",
  "vale", "vale_detalle", "conciliacion", "movimiento_inventario", "auditoria", "cola_envio",
];
const OPERACIONALES = ["solicitud_acceso", "lote", "existencia", "vale", "vale_detalle", "conciliacion", "movimiento_inventario", "cola_envio", "auditoria"];

/* Ejecuta la inicialización de la aplicación (lib/db → lib/esquema) con el entorno indicado. */
let iniciador = null;
async function inicializar(env) {
  if (!iniciador) {
    const esbuild = require(process.env.ESBUILD_PATH || "esbuild");
    iniciador = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mb-migrar-")), "iniciar.cjs");
    await esbuild.build({
      stdin: { contents: `import db from "@/lib/db"; (async () => { await db.ping(); await db.cerrar(); })().catch((e) => { console.error(e); process.exit(1); });`, resolveDir: proyecto, loader: "ts" },
      bundle: true, platform: "node", format: "cjs", outfile: iniciador,
      external: ["better-sqlite3", "pg", "@databricks/sql"], alias: { "@": proyecto }, logLevel: "error",
    });
  }
  const NODE_PATH = [path.join(proyecto, "node_modules"), process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
  const r = spawnSync(process.execPath, [iniciador], { stdio: "inherit", env: { ...process.env, NODE_PATH, ...env } });
  if (r.status !== 0) throw new Error("No fue posible inicializar el esquema.");
}

/* 1. Copia de trabajo de la base local, convertida a v2 si viene de la v11. */
const copiaDir = fs.mkdtempSync(path.join(os.tmpdir(), "mb-origen-"));
const copia = path.join(copiaDir, "mineblast.db");
fs.copyFileSync(archivo, copia);
for (const ext of ["-wal", "-shm"]) if (fs.existsSync(archivo + ext)) fs.copyFileSync(archivo + ext, copia + ext);
{
  const envSqlite = { ...process.env };
  delete envSqlite.DATABASE_URL;
  console.log("1/5 Preparando la base local (modelo v2) en una copia temporal…");
  await inicializar({ ...envSqlite, DATABASE_URL: "", MINEBLAST_DATA_DIR: copiaDir });
}

const Database = require("better-sqlite3");
const pg = require("pg");
pg.types.setTypeParser(20, (v) => Number(v));

const origen = new Database(copia, { readonly: true });
const sinTls = /sslmode=disable/.test(process.env.DATABASE_URL);
const destino = new pg.Client({
  connectionString: process.env.DATABASE_URL.replace(/[?&]sslmode=[^&]*/, ""),
  ssl: sinTls ? false : { rejectUnauthorized: Boolean(process.env.MINEBLAST_DB_CA), ...(process.env.MINEBLAST_DB_CA ? { ca: fs.readFileSync(process.env.MINEBLAST_DB_CA, "utf8") } : {}) },
});

async function contar() {
  const filas = [];
  for (const t of TABLAS) {
    const a = origen.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    const b = (await destino.query(`SELECT COUNT(*) AS n FROM ${t}`)).rows[0].n;
    filas.push({ tabla: t, sqlite: a, postgres: b, ok: a === b });
  }
  return filas;
}

async function main() {
  if (!soloVerificar) {
    console.log("2/5 Creando esquema v2 en PostgreSQL…");
    await inicializar({});
  }
  await destino.connect();

  if (soloVerificar) {
    console.table(await contar());
    return;
  }

  const ocupadas = [];
  for (const t of OPERACIONALES) {
    if ((await destino.query(`SELECT COUNT(*) AS n FROM ${t}`)).rows[0].n > 0) ocupadas.push(t);
  }
  if (ocupadas.length) {
    console.error(`El destino ya tiene datos en: ${ocupadas.join(", ")}. Migración cancelada (no se mezclan bases).`);
    process.exit(2);
  }

  console.log("3/5 Copiando tablas…");
  await destino.query("BEGIN");
  try {
    // Los catálogos y cuentas sembrados en el destino se reemplazan por los de origen (mismos id).
    await destino.query(`TRUNCATE ${TABLAS.filter((t) => t !== "auditoria").join(", ")}, sesion RESTART IDENTITY CASCADE`);
    await destino.query(`UPDATE auditoria_cadena SET ultimo_hash = '', eventos = 0 WHERE id = 1`);
    for (const t of TABLAS) {
      const colsDestino = new Set(
        (await destino.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`, [t])).rows.map((r) => r.column_name)
      );
      const cols = origen.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).filter((c) => colsDestino.has(c));
      const filas = origen.prepare(`SELECT ${cols.join(", ")} FROM ${t} ORDER BY 1`).all();
      const lote = 500;
      for (let i = 0; i < filas.length; i += lote) {
        const parte = filas.slice(i, i + lote);
        const valores = [];
        const marcas = parte.map((f) => `(${cols.map((c) => { valores.push(f[c]); return `$${valores.length}`; }).join(", ")})`);
        await destino.query(`INSERT INTO ${t} (${cols.join(", ")}) OVERRIDING SYSTEM VALUE VALUES ${marcas.join(", ")}`, valores);
      }
      console.log(`   ${t.padEnd(24)} ${filas.length} filas`);
    }

    console.log("4/5 Ajustando secuencias de id…");
    for (const t of TABLAS) {
      const conId = await destino.query(
        `SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = 'id'`,
        [t]
      );
      if (conId.rows.length === 0) continue;
      if (!(await destino.query(`SELECT pg_get_serial_sequence($1, 'id') AS s`, [t])).rows[0].s) continue;
      await destino.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM ${t}), 1), (SELECT COUNT(*) > 0 FROM ${t}))`);
    }
    await destino.query("COMMIT");
  } catch (e) {
    await destino.query("ROLLBACK");
    console.error("Error: no se migró nada (se deshizo la transacción).", e.message);
    process.exit(3);
  }

  console.log("5/5 Verificando conteos…");
  const resumen = await contar();
  console.table(resumen);
  if (resumen.some((r) => !r.ok)) {
    console.error("Los conteos no coinciden. Revise antes de usar la base en la nube.");
    process.exit(4);
  }
  console.log("Migración completa.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    origen.close();
    fs.rmSync(copiaDir, { recursive: true, force: true });
    await destino.end().catch(() => {});
  });
