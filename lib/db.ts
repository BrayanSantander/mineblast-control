/*
 * Capa de acceso a datos de MineBlast Control.
 *
 * Una sola API asíncrona para dos motores:
 *   - PostgreSQL (Amazon RDS en la nube) cuando existe DATABASE_URL;
 *   - SQLite (archivo data/mineblast.db) en desarrollo y en el puesto local.
 *
 * Las rutas escriben SQL estándar con marcadores «?». Esta capa:
 *   - traduce «?» a $1, $2… para PostgreSQL (respetando los textos entre comillas);
 *   - conserva los alias en camelCase (PostgreSQL los pasa a minúsculas);
 *   - convierte CURRENT_TIMESTAMP al mismo formato de texto que usa SQLite;
 *   - entrega COUNT/SUM como número (no como texto, que es lo que hace «pg»).
 *
 * Transacciones: `db.transaccion(async () => { ... })`. Todo lo que se ejecute
 * dentro (aunque sea en otra función, por ejemplo registrarAuditoria) usa la
 * misma conexión gracias a AsyncLocalStorage, y si algo falla se deshace todo.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";
import pg from "pg";

import { inicializarEsquema } from "@/lib/esquema";
import { traducirParaPostgres } from "@/lib/sql-dialecto";

export { traducirParaPostgres };

export type Valor = string | number | bigint | null | undefined | Buffer;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- las filas se tipan en cada consulta con «as»
export type Fila = Record<string, any>;
export type Dialecto = "sqlite" | "postgres";

export type ResultadoEjecucion = { cambios: number };

/* Conexión de bajo nivel que implementa cada motor. */
interface Conexion {
  consultar(sql: string, params: Valor[]): Promise<{ filas: Fila[]; cambios: number }>;
}

interface Motor {
  dialecto: Dialecto;
  /* Ejecuta varias sentencias DDL separadas por «;». */
  script(sql: string): Promise<void>;
  /* Conexión para una consulta suelta. */
  directa: Conexion;
  /* Abre una transacción y entrega su conexión. */
  enTransaccion<T>(fn: (c: Conexion) => Promise<T>): Promise<T>;
  cerrar(): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* Motor SQLite (better-sqlite3)                                        */
/* ------------------------------------------------------------------ */

function motorSqlite(): Motor {
  // turbopackIgnore: la ruta se resuelve en tiempo de ejecución; sin el comentario, Turbopack incluye todo el proyecto en la salida standalone (D17).
  const dir = process.env.MINEBLAST_DATA_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), "data");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const base = new Database(path.join(dir, "mineblast.db"));
  base.pragma("journal_mode = WAL");
  base.pragma("foreign_keys = ON");
  base.pragma("busy_timeout = 5000");
  // Función SHA-256 para el sellado encadenado de la auditoría (disparador auditoria_sellar).
  base.function("mb_sha256", { deterministic: true }, (texto: unknown) =>
    createHash("sha256").update(String(texto ?? ""), "utf8").digest("hex")
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cache = new Map<string, any>();
  const preparar = (sql: string) => {
    let s = cache.get(sql);
    if (!s) {
      s = base.prepare(sql);
      cache.set(sql, s);
    }
    return s;
  };

  const conexion: Conexion = {
    async consultar(sql, params) {
      const s = preparar(sql);
      const p = params.map((v) => (v === undefined ? null : v));
      if (s.reader) return { filas: s.all(...p), cambios: 0 };
      const r = s.run(...p);
      return { filas: [], cambios: r.changes };
    },
  };

  /*
   * better-sqlite3 usa una sola conexión: mientras una transacción espera
   * (await), ninguna otra petición debe colarse en ella. Se serializan con
   * una cola: las consultas sueltas esperan a que termine la transacción.
   */
  let cola: Promise<unknown> = Promise.resolve();
  let enCurso: Promise<unknown> | null = null;

  const directa: Conexion = {
    async consultar(sql, params) {
      while (enCurso) await enCurso.catch(() => undefined);
      return conexion.consultar(sql, params);
    },
  };

  return {
    dialecto: "sqlite",
    async script(sql) {
      base.exec(sql);
    },
    directa,
    enTransaccion<T>(fn: (c: Conexion) => Promise<T>) {
      const turno = cola.then(async () => {
        base.exec("BEGIN IMMEDIATE");
        try {
          const r = await fn(conexion);
          base.exec("COMMIT");
          return r;
        } catch (e) {
          if (base.inTransaction) base.exec("ROLLBACK");
          throw e;
        }
      });
      const marca = turno.finally(() => {
        if (enCurso === marca) enCurso = null;
      });
      enCurso = marca;
      cola = marca.catch(() => undefined);
      return turno;
    },
    async cerrar() {
      base.close();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Motor PostgreSQL (pg)                                                */
/* ------------------------------------------------------------------ */

function motorPostgres(url: string): Motor {
  // COUNT/SUM de enteros (int8) y NUMERIC llegan como texto: se pasan a número.
  pg.types.setTypeParser(20, (v: string) => Number(v));
  pg.types.setTypeParser(1700, (v: string) => Number(v));

  /*
   * TLS hacia RDS: obligatorio en producción. Si se entrega el certificado
   * raíz de AWS (PGSSLROOTCERT o MINEBLAST_DB_CA) se verifica el servidor.
   */
  const ca = process.env.MINEBLAST_DB_CA || process.env.PGSSLROOTCERT;
  const sinTls = /sslmode=disable/.test(url) || process.env.MINEBLAST_DB_SSL === "off";
  const ssl = sinTls
    ? false
    : ca && fs.existsSync(ca)
      ? { ca: fs.readFileSync(ca, "utf8"), rejectUnauthorized: true }
      : { rejectUnauthorized: process.env.NODE_ENV === "production" };

  console.info(
    `[db] PostgreSQL con TLS ${sinTls ? "desactivado" : ca && fs.existsSync(ca) ? `verificado con ${ca}` : "con certificados raíz del sistema"}`,
  );

  const pool = new pg.Pool({
    connectionString: url.replace(/[?&]sslmode=[^&]*/, ""),
    ssl,
    max: Number(process.env.MINEBLAST_DB_POOL) || 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: "mineblast-control",
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- resultado del driver «pg»
  const sobre = (cliente: { query: (t: string, p: unknown[]) => Promise<any> }): Conexion => ({
    async consultar(sql, params) {
      const r = await cliente.query(
        traducirParaPostgres(sql),
        params.map((v) => (v === undefined ? null : typeof v === "bigint" ? v.toString() : v))
      );
      return { filas: r.rows ?? [], cambios: r.rowCount ?? 0 };
    },
  });

  return {
    dialecto: "postgres",
    async script(sql) {
      await pool.query(sql);
    },
    directa: sobre(pool),
    async enTransaccion(fn) {
      const cliente = await pool.connect();
      try {
        await cliente.query("BEGIN");
        const r = await fn(sobre(cliente));
        await cliente.query("COMMIT");
        return r;
      } catch (e) {
        await cliente.query("ROLLBACK").catch(() => undefined);
        throw e;
      } finally {
        cliente.release();
      }
    },
    async cerrar() {
      await pool.end();
    },
  };
}

/* ------------------------------------------------------------------ */
/* API pública                                                          */
/* ------------------------------------------------------------------ */

const contexto = new AsyncLocalStorage<Conexion>();

type Global = { __mineblastMotor?: Motor; __mineblastListo?: Promise<void> };
const g = globalThis as Global;

function motor(): Motor {
  if (!g.__mineblastMotor) {
    const url = process.env.DATABASE_URL;
    /*
     * En la nube el disco del contenedor se borra en cada despliegue: sin
     * DATABASE_URL se perderían los datos. Un puesto local que use
     * «npm start» con SQLite debe declararlo con MINEBLAST_PERMITIR_SQLITE=1.
     */
    if (!url && process.env.NODE_ENV === "production" && process.env.MINEBLAST_PERMITIR_SQLITE !== "1") {
      throw new Error(
        "[db] Falta DATABASE_URL (PostgreSQL). En un puesto local con SQLite defina MINEBLAST_PERMITIR_SQLITE=1."
      );
    }
    g.__mineblastMotor = url ? motorPostgres(url) : motorSqlite();
  }
  return g.__mineblastMotor;
}

async function listo(): Promise<Motor> {
  const m = motor();
  if (!g.__mineblastListo) {
    g.__mineblastListo = inicializarEsquema(db).catch((e) => {
      g.__mineblastListo = undefined;
      throw e;
    });
  }
  await g.__mineblastListo;
  return m;
}

/* La inicialización del esquema usa la conexión directa sin esperar a «listo». */
const inicio = new AsyncLocalStorage<boolean>();

async function conexionActual(): Promise<Conexion> {
  const tx = contexto.getStore();
  if (tx) return tx;
  if (inicio.getStore()) return motor().directa;
  return (await listo()).directa;
}

export const db = {
  get dialecto(): Dialecto {
    return motor().dialecto;
  },

  /* Primera fila o undefined. */
  async uno<T = Fila>(sql: string, ...params: Valor[]): Promise<T | undefined> {
    const c = await conexionActual();
    return (await c.consultar(sql, params)).filas[0] as T | undefined;
  },

  /* Todas las filas. */
  async todos<T = Fila>(sql: string, ...params: Valor[]): Promise<T[]> {
    const c = await conexionActual();
    return (await c.consultar(sql, params)).filas as T[];
  },

  /* INSERT/UPDATE/DELETE: devuelve cuántas filas cambió. */
  async ejecutar(sql: string, ...params: Valor[]): Promise<ResultadoEjecucion> {
    const c = await conexionActual();
    const r = await c.consultar(sql, params);
    return { cambios: r.cambios };
  },

  /*
   * INSERT en una tabla con id autoincremental: devuelve el id creado.
   * En ambos motores se usa RETURNING (SQLite ≥ 3.35).
   */
  async insertar(sql: string, ...params: Valor[]): Promise<number> {
    const c = await conexionActual();
    const r = await c.consultar(`${sql.trim().replace(/;$/, "")} RETURNING id`, params);
    return Number(r.filas[0]?.id);
  },

  /* Bloqueo de fila dentro de una transacción (solo PostgreSQL lo necesita). */
  get paraActualizar(): string {
    return motor().dialecto === "postgres" ? " FOR UPDATE" : "";
  },

  async transaccion<T>(fn: () => Promise<T>): Promise<T> {
    if (contexto.getStore()) return fn(); // ya estamos dentro de una
    const m = inicio.getStore() ? motor() : await listo();
    return m.enTransaccion((c) => contexto.run(c, fn));
  },

  /* Uso interno: DDL de esquema. */
  async script(sql: string) {
    // Dentro de una transacción el DDL usa la misma conexión (PostgreSQL ejecuta varias sentencias por protocolo simple).
    const tx = contexto.getStore();
    if (tx) await tx.consultar(sql, []);
    else await motor().script(sql);
  },

  async _conInicializacion<T>(fn: () => Promise<T>): Promise<T> {
    return inicio.run(true, fn);
  },

  /* Comprueba que la base responde (endpoint de salud). */
  async ping(): Promise<boolean> {
    await db.uno("SELECT 1 AS ok");
    return true;
  },

  async cerrar() {
    if (g.__mineblastMotor) await g.__mineblastMotor.cerrar();
    g.__mineblastMotor = undefined;
    g.__mineblastListo = undefined;
  },
};

export type BaseDatos = typeof db;

/* Violación de UNIQUE en cualquiera de los dos motores. */
export function esViolacionUnica(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  return e?.code === "23505" || String(e?.message ?? "").includes("UNIQUE constraint failed") || e?.code === "SQLITE_CONSTRAINT_UNIQUE";
}

export default db;
