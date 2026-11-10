/*
 * MineBlast Control — migración de la base local SQLite a PostgreSQL (Amazon RDS).
 *
 * Uso (desde la carpeta del proyecto, con la red hacia RDS habilitada):
 *
 *   DATABASE_URL="postgres://usuario:clave@host:5432/mineblast?sslmode=require" \
 *     node scripts/migrar-sqlite-a-postgres.mjs [ruta/a/mineblast.db] [--verificar]
 *
 * Qué hace:
 *   1. Crea el esquema en PostgreSQL con el mismo código de la aplicación
 *      (lib/esquema.ts), compilado al vuelo con esbuild.
 *   2. Copia todas las tablas operacionales en orden de llaves foráneas,
 *      conservando los id, dentro de UNA transacción (todo o nada).
 *   3. Ajusta las secuencias de id para que los nuevos registros sigan
 *      después del último migrado.
 *   4. Compara el número de filas de cada tabla en origen y destino.
 *
 * Se niega a ejecutar si el destino ya tiene datos operacionales (para no
 * mezclar bases). Las sesiones no se migran: en la nube todos ingresan de
 * nuevo. Las cuentas de usuario se copian con sus contraseñas (hash scrypt).
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const proyecto = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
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

/* Orden respetando llaves foráneas. */
const TABLAS = [
  "usuarios",
  "solicitudes_acceso",
  "vales",
  "vale_detalle",
  "movimientos_inventario",
  "inventario",
  "conciliaciones",
  "sincronizacion",
  "auditoria",
];
const CON_ID_NUMERICO = TABLAS.filter((t) => t !== "usuarios");

/* 1. Esquema: se usa la misma inicialización que la aplicación. */
async function crearEsquema() {
  const esbuild = require(process.env.ESBUILD_PATH || "esbuild");
  const salida = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mb-migrar-")), "esquema.cjs");
  await esbuild.build({
    stdin: { contents: `import db from "@/lib/db"; module.exports = async () => { await db.ping(); await db.cerrar(); };`, resolveDir: proyecto, loader: "ts" },
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: salida,
    external: ["better-sqlite3", "pg", "@databricks/sql"],
    alias: { "@": proyecto },
    logLevel: "error",
  });
  await require(salida)();
}

const Database = require("better-sqlite3");
const pg = require("pg");
pg.types.setTypeParser(20, (v) => Number(v));

const origen = new Database(archivo, { readonly: true });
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
    console.log("1/4 Creando esquema en PostgreSQL…");
    await crearEsquema();
  }
  await destino.connect();

  if (soloVerificar) {
    console.table(await contar());
    return;
  }

  const ocupadas = [];
  for (const t of TABLAS.filter((t) => t !== "usuarios")) {
    if ((await destino.query(`SELECT COUNT(*) AS n FROM ${t}`)).rows[0].n > 0) ocupadas.push(t);
  }
  if (ocupadas.length) {
    console.error(`El destino ya tiene datos en: ${ocupadas.join(", ")}. Migración cancelada (no se mezclan bases).`);
    process.exit(2);
  }

  console.log("2/4 Copiando tablas…");
  await destino.query("BEGIN");
  try {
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
        const conflicto =
          t === "usuarios"
            ? ` ON CONFLICT (id) DO UPDATE SET ${cols.filter((c) => c !== "id").map((c) => `${c} = EXCLUDED.${c}`).join(", ")}`
            : "";
        await destino.query(`INSERT INTO ${t} (${cols.join(", ")}) OVERRIDING SYSTEM VALUE VALUES ${marcas.join(", ")}${conflicto}`, valores);
      }
      console.log(`   ${t.padEnd(24)} ${filas.length} filas`);
    }

    console.log("3/4 Ajustando secuencias de id…");
    for (const t of CON_ID_NUMERICO) {
      await destino.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM ${t}), 1), (SELECT COUNT(*) > 0 FROM ${t}))`);
    }
    await destino.query("COMMIT");
  } catch (e) {
    await destino.query("ROLLBACK");
    console.error("Error: no se migró nada (se deshizo la transacción).", e.message);
    process.exit(3);
  }

  console.log("4/4 Verificando conteos…");
  const resumen = await contar();
  console.table(resumen);
  if (resumen.some((r) => !r.ok && r.tabla !== "usuarios")) {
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
    await destino.end().catch(() => {});
  });
