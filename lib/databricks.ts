/*
 * Conexión con Databricks SQL (capa operacional central, Data Warehouse
 * y vistas analíticas).
 *
 * Credenciales, en orden de preferencia:
 *   0. En la nube (producción): OAuth máquina a máquina con una entidad de
 *      servicio de Databricks (DATABRICKS_CLIENT_ID y DATABRICKS_CLIENT_SECRET,
 *      guardados en AWS Secrets Manager). No depende de una persona ni de un
 *      token personal; el token de acceso dura una hora y lo renueva el driver.
 *   1. DATABRICKS_TOKEN (token personal de acceso) en .env.local.
 *   2. Databricks CLI con el perfil DATABRICKS_CONFIG_PROFILE (por
 *      defecto «mineblast»), autenticado previamente con
 *      `databricks auth login --host <host> --profile mineblast`.
 *
 * Los tokens OAuth de la CLI vencen cerca de una hora después de
 * emitirse: la conexión se renueva antes y se reintenta una vez si
 * Databricks rechaza la credencial.
 */

import { DBSQLClient } from "@databricks/sql";
import { execFileSync } from "node:child_process";

const host = process.env.DATABRICKS_SERVER_HOSTNAME || "dbc-ea1ad31e-4ac2.cloud.databricks.com";
const httpPath = process.env.DATABRICKS_HTTP_PATH || "/sql/1.0/warehouses/84ac3b16f41a8b1f";
const perfil = process.env.DATABRICKS_CONFIG_PROFILE || "mineblast";

const RENOVAR_CADA_MS = 40 * 60 * 1000;

/* Error con un mensaje comprensible para el usuario y la acción para corregirlo. */
export class DatabricksNoDisponible extends Error {
  motivo: "SIN_CREDENCIAL" | "SIN_CONEXION" | "CONSULTA";
  ayuda: string;

  constructor(motivo: DatabricksNoDisponible["motivo"], mensaje: string, ayuda: string) {
    super(mensaje);
    this.name = "DatabricksNoDisponible";
    this.motivo = motivo;
    this.ayuda = ayuda;
  }
}

const AYUDA_CREDENCIAL =
  `Define DATABRICKS_TOKEN en .env.local, o autentica la CLI con: ` +
  `databricks auth login --host https://${host} --profile ${perfil}`;

function obtenerToken(): string {
  if (process.env.DATABRICKS_TOKEN) {
    return process.env.DATABRICKS_TOKEN;
  }

  let salida: string;
  try {
    salida = execFileSync("databricks", ["auth", "token", "-p", perfil, "-o", "json"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 20_000,
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const e = error as { code?: string; stderr?: string | Buffer };
    const detalle = String(e.stderr ?? "").trim();
    const noInstalada = e.code === "ENOENT" || /not recognized|no se reconoce|not found/i.test(detalle);

    throw new DatabricksNoDisponible(
      "SIN_CREDENCIAL",
      noInstalada
        ? "La CLI de Databricks no está instalada o no está en el PATH, y no hay DATABRICKS_TOKEN configurado."
        : `La CLI de Databricks no entregó un token para el perfil «${perfil}» (sesión vencida o perfil inexistente).`,
      AYUDA_CREDENCIAL
    );
  }

  try {
    const auth = JSON.parse(salida);
    if (auth.access_token) return auth.access_token as string;
  } catch {
    /* salida no JSON */
  }

  throw new DatabricksNoDisponible(
    "SIN_CREDENCIAL",
    `La CLI de Databricks respondió sin token para el perfil «${perfil}».`,
    AYUDA_CREDENCIAL
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Conexion = any; // tipos del conector varían entre versiones 1.x y 2.x

let cliente: DBSQLClient | null = null;
let conexion: Conexion | null = null;
let conectadaEn = 0;

async function cerrarConexion() {
  const c = cliente;
  cliente = null;
  conexion = null;
  if (c) await c.close().catch(() => {});
}

/*
 * OAuth máquina a máquina (entidad de servicio). El token se pide aquí, con el
 * flujo client_credentials y el alcance mínimo «sql» (DATABRICKS_OAUTH_SCOPE),
 * en lugar de dejarlo al conector: el conector pide siempre «all-apis», que un
 * secreto con alcance restringido rechaza (defecto D39, despliegue en AWS).
 */
let tokenM2M: { valor: string; vence: number } | null = null;

async function obtenerTokenM2M(): Promise<string> {
  if (tokenM2M && Date.now() < tokenM2M.vence) return tokenM2M.valor;
  const id = process.env.DATABRICKS_CLIENT_ID ?? "";
  const secreto = process.env.DATABRICKS_CLIENT_SECRET ?? "";
  const alcance = process.env.DATABRICKS_OAUTH_SCOPE || "sql";
  const r = await fetch(`https://${host}/oidc/v1/token`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(`${id}:${secreto}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: alcance }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!r.ok || !j.access_token) {
    throw new Error(`${j.error ?? "HTTP " + r.status} (${j.error_description ?? "sin detalle"})`);
  }
  // Se renueva un minuto antes de que venza (los tokens duran 1 hora).
  tokenM2M = { valor: j.access_token, vence: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 60) * 1000 };
  return tokenM2M.valor;
}

async function obtenerConexion(): Promise<Conexion> {
  const m2m = Boolean(process.env.DATABRICKS_CLIENT_ID && process.env.DATABRICKS_CLIENT_SECRET);
  const tokenVencido = m2m && (!tokenM2M || Date.now() >= tokenM2M.vence);
  if (conexion && !tokenVencido && Date.now() - conectadaEn < RENOVAR_CADA_MS) {
    return conexion;
  }

  await cerrarConexion();

  try {
    const token = m2m ? await obtenerTokenM2M() : obtenerToken();
    cliente = new DBSQLClient();
    conexion = await cliente.connect({ host, path: httpPath, token });
    conectadaEn = Date.now();
    return conexion;
  } catch (error) {
    await cerrarConexion();
    throw new DatabricksNoDisponible(
      "SIN_CONEXION",
      `No fue posible conectar con Databricks (${host}): ${error instanceof Error ? error.message : String(error)}`,
      "Revisa la conexión a Internet, que el SQL Warehouse esté encendido y que la credencial sea válida."
    );
  }
}

const esErrorDeCredencial = (e: unknown) => /401|403|unauthori|invalid.*token|expired/i.test(String((e as Error)?.message ?? e));

/*
 * Parámetros con nombre (:nombre) del conector @databricks/sql (D18): los
 * valores viajan aparte del texto SQL, de modo que un dato con comillas o
 * con SQL no puede alterar la sentencia. Todos se envían como texto y la
 * sentencia los convierte con CAST(NULLIF(:p, '') AS tipo); el texto vacío
 * representa NULL.
 */
export type ParametrosDatabricks = Record<string, string | number | null | undefined>;

function normalizarParametros(params?: ParametrosDatabricks): Record<string, string> | undefined {
  if (!params) return undefined;
  const salida: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) salida[k] = v === null || v === undefined ? "" : String(v);
  return salida;
}

/*
 * Modo simulado SOLO para pruebas automáticas (nunca en producción):
 * MINEBLAST_DATABRICKS_SIMULADO=1 registra cada sentencia y sus parámetros
 * en globalThis.__mineblastDatabricks y responde como si Databricks las
 * hubiera aceptado; MINEBLAST_DATABRICKS_SIMULADO=sin_conexion simula la caída.
 */
type LlamadaSimulada = { sql: string; params?: Record<string, string> };
function simulado(): string | null {
  if (process.env.NODE_ENV === "production") return null;
  return process.env.MINEBLAST_DATABRICKS_SIMULADO || null;
}
function ejecutarSimulado(modo: string, sql: string, params?: Record<string, string>) {
  if (modo === "sin_conexion") {
    throw new DatabricksNoDisponible("SIN_CONEXION", "Databricks simulado sin conexión.", "Modo de prueba.");
  }
  const g = globalThis as unknown as { __mineblastDatabricks?: LlamadaSimulada[] };
  (g.__mineblastDatabricks ??= []).push({ sql, params });
  if (/^\s*SELECT\s+registro_uuid/i.test(sql) && params?.registro_uuid) return [{ registro_uuid: params.registro_uuid }];
  return [];
}

async function ejecutar(sql: string, params?: Record<string, string>) {
  const c = await obtenerConexion();
  const session = await c.openSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let operation: any;
  try {
    operation = await session.executeStatement(sql, {
      runAsync: false,
      maxRows: 1000,
      ...(params && Object.keys(params).length > 0 ? { namedParameters: params } : {}),
    });
    return await operation.fetchAll();
  } finally {
    if (operation) await operation.close().catch(() => {});
    await session.close().catch(() => {});
  }
}

export async function queryDatabricks(sql: string, parametros?: ParametrosDatabricks) {
  const params = normalizarParametros(parametros);
  const modo = simulado();
  if (modo) return ejecutarSimulado(modo, sql, params);
  try {
    return await ejecutar(sql, params);
  } catch (error) {
    if (error instanceof DatabricksNoDisponible) throw error;

    // Token vencido: se renueva la conexión y se reintenta una sola vez.
    if (esErrorDeCredencial(error)) {
      tokenM2M = null;
      await cerrarConexion();
      return await ejecutar(sql, params);
    }
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Diagnóstico para las pantallas analíticas                            */
/* ------------------------------------------------------------------ */

type Estado = { disponible: boolean; motivo?: string; mensaje?: string; ayuda?: string; verificado: string };

let estadoCache: { estado: Estado; en: number } | null = null;

export async function estadoDatabricks(forzar = false): Promise<Estado> {
  const vigencia = estadoCache?.estado.disponible ? 5 * 60_000 : 30_000;
  if (!forzar && estadoCache && Date.now() - estadoCache.en < vigencia) {
    return estadoCache.estado;
  }

  let estado: Estado;
  try {
    await queryDatabricks("SELECT 1 AS ok");
    estado = { disponible: true, verificado: new Date().toISOString() };
  } catch (error) {
    const e = error instanceof DatabricksNoDisponible ? error : null;
    estado = {
      disponible: false,
      motivo: e?.motivo ?? "SIN_CONEXION",
      mensaje: e?.message ?? (error instanceof Error ? error.message : String(error)),
      ayuda: e?.ayuda ?? "Revisa la conexión con Databricks.",
      verificado: new Date().toISOString(),
    };
  }

  estadoCache = { estado, en: Date.now() };
  return estado;
}
