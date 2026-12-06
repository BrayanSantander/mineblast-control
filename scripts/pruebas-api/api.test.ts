/*
 * MineBlast Control · Pruebas de la API (PA01–PA35)
 *
 * Ejecuta los Route Handlers reales dentro del mismo proceso (sin levantar
 * el servidor) contra una base de datos de prueba:
 *   - SQLite temporal (por omisión), o
 *   - PostgreSQL si DATABASE_URL apunta a una base DESECHABLE y además
 *     MINEBLAST_PRUEBAS_BD_DESECHABLE=1 (las pruebas escriben datos).
 * Databricks se reemplaza por el modo simulado (MINEBLAST_DATABRICKS_SIMULADO),
 * que registra cada sentencia y sus parámetros sin conectarse a nada.
 *
 * Ejecutar: npm run prueba:api
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";

import { NextRequest } from "next/server";

import * as login from "../../app/api/auth/login/route";
import * as vales from "../../app/api/vales/route";
import * as supervisores from "../../app/api/vales/supervisores/route";
import * as despachos from "../../app/api/despachos/route";
import * as estadoVale from "../../app/api/vales/estado/route";
import * as dashFiltrado from "../../app/api/dashboard/filtrado/route";
import * as reporteMensual from "../../app/api/reportes/mensual/route";
import { resumirOrigen, textoOrigen } from "../../lib/origen-datos";
import * as movimientos from "../../app/api/movimientos/route";
import * as inventario from "../../app/api/inventario/route";
import * as conciliacion from "../../app/api/conciliacion/route";
import * as ajustar from "../../app/api/conciliacion/ajustar/route";
import * as sincronizacion from "../../app/api/sincronizacion/route";
import * as verificar from "../../app/api/auditoria/verificar/route";
import * as adminUsuarios from "../../app/api/admin/usuarios/route";
import * as password from "../../app/api/auth/password/route";
import { db } from "../../lib/db";
import { hashPassword } from "../../lib/seguridad";
import { ipCliente } from "../../lib/ip-cliente";

const BASE = "http://localhost:3000";
const HOY = new Date().toISOString().slice(0, 10);
const SUFIJO = Date.now().toString(36).toUpperCase(); // permite repetir en la misma base
const LOTE_EMU = `EMU-${SUFIJO}`;
const LOTE_PEN = `PEN-${SUFIJO}`;

type Modulo = Record<string, (r: NextRequest) => Promise<Response>>;
// Las respuestas JSON de la API se recorren libremente en las aserciones: un único alias sin tipo fijo.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
type Resp = { status: number; json: Json };

class Cliente {
  cookie = "";
  constructor(public usuario: string) {}
  async llamar(mod: Modulo, metodo: string, ruta: string, body?: unknown, cabeceras: Record<string, string> = {}): Promise<Resp> {
    const req = new NextRequest(BASE + ruta, {
      method: metodo,
      headers: { "content-type": "application/json", cookie: this.cookie, "user-agent": "pruebas-api", origin: BASE, host: "localhost:3000", ...cabeceras },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const res = await mod[metodo](req);
    const sc = res.headers.get("set-cookie");
    if (sc && sc.includes("=")) this.cookie = sc.split(";")[0];
    return { status: res.status, json: await res.json().catch(() => null) };
  }
  async entrar(password = process.env.MINEBLAST_PASSWORD_INICIAL!) {
    const r = await this.llamar(login as unknown as Modulo, "POST", "/api/auth/login", { usuario: this.usuario, password });
    assert.equal(r.status, 200, `login ${this.usuario}: ${JSON.stringify(r.json)}`);
    return r;
  }
}

const jefe = new Cliente("jefeturno");
const polvorin = new Cliente("polvorin");
const supervisor = new Cliente("supervisor");
const admin = new Cliente("admin");
const M = (m: unknown) => m as Modulo;

const estado: Record<string, Json> = {};

function llamadasDatabricks(): { sql: string; params?: Record<string, string> }[] {
  return ((globalThis as unknown as { __mineblastDatabricks?: Json[] }).__mineblastDatabricks ??= []);
}

async function saldo(explosivo: string, lote: string): Promise<number> {
  const r = await polvorin.llamar(M(inventario), "GET", "/api/inventario");
  const f = r.json.datos.find((x: Json) => x.explosivo === explosivo && x.lote === lote);
  return f ? Number(f.stock_actual) : NaN;
}

after(async () => {
  // MINEBLAST_VOLCAR_DATABRICKS=archivo.json guarda lo que se habría enviado a Databricks
  // (insumo de scripts/pruebas-dw-v2 para probar la carga del DW).
  if (process.env.MINEBLAST_VOLCAR_DATABRICKS) {
    fs.writeFileSync(process.env.MINEBLAST_VOLCAR_DATABRICKS, JSON.stringify(llamadasDatabricks(), null, 1));
  }
  await db.cerrar();
});

test("PA01 inicio de sesión: clave incorrecta 401, correcta 200 con cookie de sesión", async () => {
  const malo = await new Cliente("jefeturno").llamar(M(login), "POST", "/api/auth/login", { usuario: "jefeturno", password: "incorrecta-123" });
  assert.equal(malo.status, 401);
  assert.equal(malo.json.codigo, "CREDENCIALES");
  for (const c of [jefe, polvorin, supervisor, admin]) await c.entrar();
  assert.ok(jefe.cookie.length > 20);
});

test("PA02 sin sesión la API responde 401", async () => {
  const r = await new Cliente("nadie").llamar(M(vales), "GET", "/api/vales");
  assert.equal(r.status, 401);
});

test("PA03 control de acceso por rol (RBAC): 403 a quien no tiene el permiso", async () => {
  assert.equal((await jefe.llamar(M(despachos), "POST", "/api/despachos", { vale_id: 1 })).status, 403);
  assert.equal((await polvorin.llamar(M(vales), "POST", "/api/vales", {})).status, 403);
  assert.equal((await polvorin.llamar(M(ajustar), "POST", "/api/conciliacion/ajustar", { conciliacion_id: 1 })).status, 403);
  assert.equal((await jefe.llamar(M(adminUsuarios), "GET", "/api/admin/usuarios")).status, 403);
  assert.equal((await admin.llamar(M(adminUsuarios), "GET", "/api/admin/usuarios")).status, 200);
});

test("PA04 reabastecimiento crea el lote con su proveedor y deja el saldo", async () => {
  const a = await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", {
    fecha: HOY, tipo_movimiento: "REABASTECIMIENTO", explosivo: "EMULNOR 3000", cantidad: 500, unidad: "KG",
    lote: LOTE_EMU, proveedor: "Proveedor de Prueba S.A.", documento_referencia: "GD-1001",
  });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  assert.equal(a.json.stock_actual, 500);
  const b = await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", {
    fecha: HOY, tipo_movimiento: "REABASTECIMIENTO", explosivo: "PENTEX CILINDRICO 225", cantidad: 40, unidad: "UN", lote: LOTE_PEN,
  });
  assert.equal(b.status, 201, JSON.stringify(b.json));
  assert.equal(await saldo("EMULNOR 3000", LOTE_EMU), 500);
  assert.equal(await saldo("PENTEX CILINDRICO 225", LOTE_PEN), 40);
});

test("PA05 catálogo: unidad distinta a la del explosivo y explosivo inexistente → 400", async () => {
  const u = await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", {
    fecha: HOY, tipo_movimiento: "REABASTECIMIENTO", explosivo: "EMULNOR 3000", cantidad: 5, unidad: "UN", lote: LOTE_EMU,
  });
  assert.equal(u.status, 400);
  const e = await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", {
    fecha: HOY, tipo_movimiento: "REABASTECIMIENTO", explosivo: "DINAMITA INVENTADA", cantidad: 5, lote: "X1",
  });
  assert.equal(e.status, 400);
});

test("PA06 D20: DESPACHO y AJUSTE no se registran a mano (400 TIPO_NO_MANUAL)", async () => {
  for (const tipo of ["DESPACHO", "AJUSTE_ENTRADA", "AJUSTE_SALIDA"]) {
    const r = await supervisor.llamar(M(movimientos), "POST", "/api/movimientos", {
      fecha: HOY, tipo_movimiento: tipo, explosivo: "EMULNOR 3000", cantidad: 1, lote: LOTE_EMU,
    });
    // supervisor no tiene REABASTECER ni REGISTRAR_DEVOLUCION → 403; el polvorín recibe 400.
    assert.equal(r.status, 403);
    const p = await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", {
      fecha: HOY, tipo_movimiento: tipo, explosivo: "EMULNOR 3000", cantidad: 1, lote: LOTE_EMU,
    });
    assert.equal(p.status, 400);
    assert.equal(p.json.codigo, "TIPO_NO_MANUAL");
  }
});

test("PA07 vale con dos líneas: clave (vale_id, nro_linea) y lote del catálogo", async () => {
  estado.uuidVale = randomUUID();
  estado.numeroVale = `V-${SUFIJO}-1`;
  const r = await jefe.llamar(M(vales), "POST", "/api/vales", {
    registro_uuid: estado.uuidVale, numero_vale: estado.numeroVale, fecha_vale: HOY, turno: "DIA",
    sector: "Sector Norte", labor: "O'Higgins 2", nivel: "N-120", tipo: "Desarrollo",
    detalle: [
      { explosivo: "EMULNOR 3000", cantidad: 120, unidad: "KG", lote: LOTE_EMU },
      { explosivo: "PENTEX CILINDRICO 225", cantidad: 10, lote: LOTE_PEN },
    ],
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.lineas, 2);
  estado.valeId = r.json.vale_id;
  const g = await jefe.llamar(M(vales), "GET", "/api/vales?detalle=1");
  const v = g.json.datos.find((x: Json) => x.id === estado.valeId);
  assert.equal(v.labor, "O'HIGGINS 2");
  assert.equal(v.turno, "DIA");
  assert.deepEqual(v.detalle.map((l: Json) => l.nro_linea), [1, 2]);
  assert.equal(v.detalle[1].unidad, "UN");
});

test("PA08 idempotencia del modo sin conexión: mismo UUID → 200 duplicado; mismo número con otro UUID → 409", async () => {
  const cuerpo = { numero_vale: estado.numeroVale, fecha_vale: HOY, turno: "DIA", labor: "O'Higgins 2", detalle: [{ explosivo: "EMULNOR 3000", cantidad: 1, lote: LOTE_EMU }] };
  const d = await jefe.llamar(M(vales), "POST", "/api/vales", { ...cuerpo, registro_uuid: estado.uuidVale });
  assert.equal(d.status, 200);
  assert.equal(d.json.duplicado, true);
  assert.equal(d.json.vale_id, estado.valeId);
  const c = await jefe.llamar(M(vales), "POST", "/api/vales", { ...cuerpo, registro_uuid: randomUUID() });
  assert.equal(c.status, 409);
});

test("PA09 vale con lote inexistente o turno inválido → 400 y nada queda escrito", async () => {
  const antes = (await jefe.llamar(M(vales), "GET", "/api/vales")).json.datos.length;
  const l = await jefe.llamar(M(vales), "POST", "/api/vales", {
    numero_vale: `V-${SUFIJO}-X`, fecha_vale: HOY, turno: "DIA", labor: "L1",
    detalle: [{ explosivo: "EMULNOR 3000", cantidad: 1, lote: "NO-EXISTE" }],
  });
  assert.equal(l.status, 400);
  const t = await jefe.llamar(M(vales), "POST", "/api/vales", {
    numero_vale: `V-${SUFIJO}-Y`, fecha_vale: HOY, turno: "TARDE", labor: "L1", detalle: [{ explosivo: "EMULNOR 3000", cantidad: 1 }],
  });
  assert.equal(t.status, 400);
  assert.equal((await jefe.llamar(M(vales), "GET", "/api/vales")).json.datos.length, antes);
});

test("PA10 despacho: una salida por línea ligada a (vale_id, nro_linea); segundo despacho → 409", async () => {
  const r = await polvorin.llamar(M(despachos), "POST", "/api/despachos", { vale_id: estado.valeId });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.productos_despachados, 2);
  assert.deepEqual(r.json.movimientos.map((m: Json) => m.nro_linea), [1, 2]);
  assert.equal(await saldo("EMULNOR 3000", LOTE_EMU), 380);
  assert.equal(await saldo("PENTEX CILINDRICO 225", LOTE_PEN), 30);
  const otra = await polvorin.llamar(M(despachos), "POST", "/api/despachos", { vale_id: estado.valeId });
  assert.equal(otra.status, 409);
  const movs = (await polvorin.llamar(M(movimientos), "GET", "/api/movimientos")).json.datos.filter((m: Json) => m.vale_id === estado.valeId);
  assert.equal(movs.length, 2);
  assert.ok(movs.every((m: Json) => m.tipo_movimiento === "DESPACHO" && m.vale_uuid === estado.uuidVale));
});

test("PA11 despacho con stock insuficiente → 409 sin cambios parciales (atomicidad)", async () => {
  const v = await jefe.llamar(M(vales), "POST", "/api/vales", {
    numero_vale: `V-${SUFIJO}-2`, fecha_vale: HOY, turno: "NOCHE", labor: "Rampa 3",
    detalle: [
      { explosivo: "PENTEX CILINDRICO 225", cantidad: 5, lote: LOTE_PEN },
      { explosivo: "EMULNOR 3000", cantidad: 9999, lote: LOTE_EMU },
    ],
  });
  assert.equal(v.status, 201);
  estado.valeSinStock = v.json.vale_id;
  const r = await polvorin.llamar(M(despachos), "POST", "/api/despachos", { vale_id: v.json.vale_id });
  assert.equal(r.status, 409);
  assert.equal(await saldo("PENTEX CILINDRICO 225", LOTE_PEN), 30); // la primera línea no se descontó
  const g = (await jefe.llamar(M(vales), "GET", "/api/vales")).json.datos.find((x: Json) => x.id === v.json.vale_id);
  assert.equal(g.estado, "PENDIENTE");
});

test("PA12 devolución ligada a la línea del vale y limitada a lo despachado", async () => {
  const base = { fecha: HOY, tipo_movimiento: "DEVOLUCION", explosivo: "EMULNOR 3000", lote: LOTE_EMU };
  assert.equal((await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", { ...base, cantidad: 5 })).status, 400); // sin vale
  assert.equal((await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", { ...base, cantidad: 5, vale_id: estado.valeSinStock })).status, 409); // no despachado
  assert.equal((await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", { ...base, cantidad: 121, vale_id: estado.valeId })).status, 409); // > 120
  const ok = await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", { ...base, cantidad: 20, numero_vale: estado.numeroVale });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal(ok.json.nro_linea, 1);
  assert.equal(ok.json.stock_actual, 400);
  const resto = await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", { ...base, cantidad: 101, vale_id: estado.valeId });
  assert.equal(resto.status, 409); // quedan 100 por devolver
  const linea = (await jefe.llamar(M(vales), "GET", "/api/vales?detalle=1")).json.datos.find((x: Json) => x.id === estado.valeId).detalle[0];
  assert.equal(Number(linea.cantidad_despachada), 120);
  assert.equal(Number(linea.cantidad_devuelta), 20);
});

test("PA13 conciliación con diferencia y ajuste autorizado por el supervisor", async () => {
  const c = await polvorin.llamar(M(conciliacion), "POST", "/api/conciliacion", { fecha: HOY, explosivo: "EMULNOR 3000", lote: LOTE_EMU, stock_fisico: 395 });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  assert.equal(c.json.estado, "DIFERENCIA");
  assert.equal(c.json.diferencia, -5);
  const a = await supervisor.llamar(M(ajustar), "POST", "/api/conciliacion/ajustar", { conciliacion_id: c.json.conciliacion_id });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  assert.equal(a.json.tipo_movimiento, "AJUSTE_SALIDA");
  assert.equal(a.json.stock_actual, 395);
  assert.equal(await saldo("EMULNOR 3000", LOTE_EMU), 395);
  const otra = await supervisor.llamar(M(ajustar), "POST", "/api/conciliacion/ajustar", { conciliacion_id: c.json.conciliacion_id });
  assert.equal(otra.status, 409);
  const lista = (await supervisor.llamar(M(conciliacion), "GET", "/api/conciliacion")).json.datos;
  const fila = lista.find((x: Json) => x.id === c.json.conciliacion_id);
  assert.equal(fila.estado, "AJUSTADA");
  assert.equal(fila.autoriza_id, "USR-003");
});

test("PA14 ajuste rechazado si el stock cambió después del conteo (409)", async () => {
  const c = await polvorin.llamar(M(conciliacion), "POST", "/api/conciliacion", { fecha: HOY, explosivo: "PENTEX CILINDRICO 225", lote: LOTE_PEN, stock_fisico: 29 });
  assert.equal(c.status, 201);
  await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", { fecha: HOY, tipo_movimiento: "REABASTECIMIENTO", explosivo: "PENTEX CILINDRICO 225", cantidad: 10, lote: LOTE_PEN });
  const a = await supervisor.llamar(M(ajustar), "POST", "/api/conciliacion/ajustar", { conciliacion_id: c.json.conciliacion_id });
  assert.equal(a.status, 409);
  assert.equal(await saldo("PENTEX CILINDRICO 225", LOTE_PEN), 40);
});

test("PA15 conciliación sin diferencia queda CONCILIADO y no admite ajuste (400)", async () => {
  const c = await polvorin.llamar(M(conciliacion), "POST", "/api/conciliacion", { fecha: HOY, explosivo: "PENTEX CILINDRICO 225", lote: LOTE_PEN, stock_fisico: 40 });
  assert.equal(c.json.estado, "CONCILIADO");
  assert.equal((await supervisor.llamar(M(ajustar), "POST", "/api/conciliacion/ajustar", { conciliacion_id: c.json.conciliacion_id })).status, 400);
  assert.equal((await polvorin.llamar(M(conciliacion), "POST", "/api/conciliacion", { fecha: HOY, explosivo: "EMULNOR 3000", lote: "NO-EXISTE", stock_fisico: 1 })).status, 404);
});

test("PA16 saldo = entradas − salidas por lote (inventario coherente con el kardex)", async () => {
  const filas = await db.todos<{ lote_id: number; stock_actual: number; neto: number }>(`
    SELECT x.lote_id, x.stock_actual,
           COALESCE(SUM(CASE WHEN m.tipo_movimiento_id IN (1, 3, 4) THEN m.cantidad WHEN m.tipo_movimiento_id IN (2, 5) THEN -m.cantidad ELSE 0 END), 0) AS neto
      FROM existencia x
      JOIN lote l ON l.id = x.lote_id
      LEFT JOIN movimiento_inventario m ON m.lote_id = x.lote_id
     WHERE l.codigo_lote IN (?, ?)
     GROUP BY x.lote_id, x.stock_actual`, LOTE_EMU, LOTE_PEN);
  assert.equal(filas.length, 2);
  for (const f of filas) assert.equal(Number(f.stock_actual), Number(f.neto));
});

test("PA17 integridad del modelo v2: cada movimiento tiene su documento de origen", async () => {
  const r = await db.uno<{ malos: number }>(`
    SELECT COUNT(*) AS malos FROM movimiento_inventario m
     WHERE m.fuente_origen <> 'MIGRACION_V11' AND NOT (
       (m.tipo_movimiento_id = 1 AND m.vale_id IS NULL AND m.conciliacion_id IS NULL)
       OR (m.tipo_movimiento_id IN (2, 3) AND EXISTS (SELECT 1 FROM vale_detalle d WHERE d.vale_id = m.vale_id AND d.nro_linea = m.nro_linea))
       OR (m.tipo_movimiento_id IN (4, 5) AND EXISTS (SELECT 1 FROM conciliacion c WHERE c.id = m.conciliacion_id)))`);
  assert.equal(Number(r?.malos), 0);
  // La base rechaza un despacho sin línea de vale aunque alguien lo intente por SQL.
  await assert.rejects(
    db.ejecutar(
      `INSERT INTO movimiento_inventario (registro_uuid, fecha, tipo_movimiento_id, lote_id, cantidad) SELECT ?, ?, 2, id, 1 FROM lote WHERE codigo_lote = ?`,
      randomUUID(), HOY, LOTE_EMU
    )
  );
});

test("PA18 validación de entrada: __proto__ y textos excesivos → 400", async () => {
  const r = await jefe.llamar(M(vales), "POST", "/api/vales", JSON.parse('{"__proto__": {"x": 1}, "numero_vale": "A"}'));
  assert.equal(r.status, 400);
  const t = await jefe.llamar(M(vales), "POST", "/api/vales", { numero_vale: "x".repeat(600) });
  assert.equal(t.status, 400);
});

test("PA19 sincronización sin conexión: SIN_CONEXION y los registros siguen pendientes", async () => {
  process.env.MINEBLAST_DATABRICKS_SIMULADO = "sin_conexion";
  try {
    const r = await jefe.llamar(M(sincronizacion), "POST", "/api/sincronizacion");
    assert.equal(r.status, 200);
    assert.equal(r.json.estado, "SIN_CONEXION");
    const g = await jefe.llamar(M(sincronizacion), "GET", "/api/sincronizacion");
    assert.ok(g.json.vales.pendientes >= 2);
  } finally {
    process.env.MINEBLAST_DATABRICKS_SIMULADO = "1";
  }
});

test("PA20 sincronización (D18): MERGE con parámetros, sin valores en el texto SQL, e idempotente", async () => {
  llamadasDatabricks().length = 0;
  const r = await jefe.llamar(M(sincronizacion), "POST", "/api/sincronizacion");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.estado, "OK", JSON.stringify(r.json));
  assert.ok(r.json.vales_procesados >= 2);
  assert.ok(r.json.movimientos_procesados >= 5);
  const merges = llamadasDatabricks().filter((l) => l.sql.startsWith("MERGE"));
  const deVale = merges.find((l) => l.params?.numero_vale === estado.numeroVale);
  assert.ok(deVale, "el vale se envió como parámetro");
  for (const l of merges) {
    assert.ok(!l.sql.includes("O'HIGGINS") && !l.sql.includes(estado.numeroVale), "ningún dato va concatenado al SQL");
  }
  const lineaUno = merges.find((l) => l.sql.includes("operacional.vale_detalle") && l.params?.vale_uuid === estado.uuidVale && l.params?.nro_linea === "1");
  assert.equal(lineaUno?.params?.cantidad_despachada, "120");
  assert.equal(lineaUno?.params?.cantidad_devuelta, "20");
  const g = await jefe.llamar(M(sincronizacion), "GET", "/api/sincronizacion");
  assert.equal(g.json.vales.pendientes + g.json.movimientos.pendientes + g.json.conciliaciones.pendientes, 0);
  const otra = await jefe.llamar(M(sincronizacion), "POST", "/api/sincronizacion");
  assert.equal(otra.json.vales_procesados + otra.json.movimientos_procesados + otra.json.conciliaciones_procesadas, 0);
});

test("PA21 D13: el pipeline v1 no copia el nombre del responsable al DW", async () => {
  const sqls = llamadasDatabricks().map((l) => l.sql).filter((s) => s.includes("fact_conciliaciones_inventario"));
  assert.ok(sqls.length > 0, "el pipeline se ejecutó");
  assert.ok(sqls.every((s) => !/TRIM\(c\.responsable\)/.test(s)));
  // Lo sembrado para demostración (fuente_origen SINTETICO_*) nunca se carga como operacional.
  const consumo = llamadasDatabricks().map((l) => l.sql).filter((s) => s.includes("fact_consumo_explosivos") && s.includes("tipo_dato"));
  assert.ok(consumo.some((s) => /LIKE 'SINTETICO%'/.test(s)), "el pipeline v1 clasifica el origen por fuente_origen");
});

test("PA22 D19: la IP del cliente sale de la entrada que agrega el balanceador, no de la que envía el cliente", () => {
  const req = { headers: new Headers({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" }) };
  process.env.MINEBLAST_PROXIES_CONFIABLES = "1";
  assert.equal(ipCliente(req), "203.0.113.9");
  process.env.MINEBLAST_PROXIES_CONFIABLES = "0";
  assert.equal(ipCliente(req), "local");
  process.env.MINEBLAST_PROXIES_CONFIABLES = "1";
  assert.equal(ipCliente({ headers: new Headers({ "x-forwarded-for": "<script>" }) }), "local");
});

test("PA23 auditoría encadenada: la cadena SHA-256 verifica sin rupturas", async () => {
  const r = await supervisor.llamar(M(verificar), "GET", "/api/auditoria/verificar");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.integra, true, JSON.stringify(r.json));
  await assert.rejects(db.ejecutar(`DELETE FROM auditoria WHERE id = (SELECT MIN(id) FROM auditoria)`));
});

test("PA24 cola de envío: cada vale, movimiento y conciliación quedó encolado y confirmado", async () => {
  const r = await db.uno<{ sin_cola: number }>(`
    SELECT (SELECT COUNT(*) FROM vale v WHERE NOT EXISTS (SELECT 1 FROM cola_envio q WHERE q.entidad = 'VALE' AND q.registro_uuid = v.registro_uuid))
         + (SELECT COUNT(*) FROM movimiento_inventario m WHERE NOT EXISTS (SELECT 1 FROM cola_envio q WHERE q.entidad = 'MOVIMIENTO_INVENTARIO' AND q.registro_uuid = m.registro_uuid))
         + (SELECT COUNT(*) FROM conciliacion c WHERE NOT EXISTS (SELECT 1 FROM cola_envio q WHERE q.entidad = 'CONCILIACION' AND q.registro_uuid = c.registro_uuid)) AS sin_cola`);
  assert.equal(Number(r?.sin_cola), 0);
});

/* Cuentas, separación de funciones y concurrencia (PA25–PA29)          */

const supervisor2 = new Cliente(`sup2${SUFIJO.toLowerCase()}`);
const CLAVE_NUEVA = "Tronadura-Segura-2026-Atacama";

test("PA25 alta de cuenta: clave temporal, cambio obligatorio antes de operar y desactivación que cierra la sesión", async () => {
  const alta = await admin.llamar(M(adminUsuarios), "POST", "/api/admin/usuarios", {
    usuario: supervisor2.usuario, nombre: "Supervisor Segundo Prueba", cargo: "Supervisor", rol: "SUPERVISOR", enviarCorreo: false,
  });
  assert.equal(alta.status, 201, JSON.stringify(alta.json));
  const temporal = alta.json.credencial.password;
  assert.ok(typeof temporal === "string" && temporal.length >= 12);
  await supervisor2.entrar(temporal);
  const bloqueado = await supervisor2.llamar(M(conciliacion), "GET", "/api/conciliacion");
  assert.equal(bloqueado.status, 403);
  assert.equal(bloqueado.json.codigo, "CAMBIO_PASSWORD");
  const cambio = await supervisor2.llamar(M(password), "POST", "/api/auth/password", { actual: temporal, nueva: CLAVE_NUEVA, confirmacion: CLAVE_NUEVA });
  assert.equal(cambio.status, 200, JSON.stringify(cambio.json));
  await supervisor2.entrar(CLAVE_NUEVA);
  assert.equal((await supervisor2.llamar(M(conciliacion), "GET", "/api/conciliacion")).status, 200);
  estado.idSupervisor2 = alta.json.id;
  // Un perfil sin el permiso no puede crear cuentas (escalamiento de privilegios).
  const escalada = await supervisor2.llamar(M(adminUsuarios), "POST", "/api/admin/usuarios", { usuario: "intruso", nombre: "Intruso Prueba", rol: "ADMINISTRADOR" });
  assert.equal(escalada.status, 403);
});

test("PA26 separación de funciones: quien cuenta no autoriza su propio ajuste", async () => {
  const c = await supervisor.llamar(M(conciliacion), "POST", "/api/conciliacion", { fecha: HOY, explosivo: "PENTEX CILINDRICO 225", lote: LOTE_PEN, stock_fisico: 38 });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const propio = await supervisor.llamar(M(ajustar), "POST", "/api/conciliacion/ajustar", { conciliacion_id: c.json.conciliacion_id });
  assert.equal(propio.status, 403);
  assert.equal(propio.json.codigo, "SEPARACION_FUNCIONES");
  const otro = await supervisor2.llamar(M(ajustar), "POST", "/api/conciliacion/ajustar", { conciliacion_id: c.json.conciliacion_id });
  assert.equal(otro.status, 201, JSON.stringify(otro.json));
  assert.equal(await saldo("PENTEX CILINDRICO 225", LOTE_PEN), 38);
});

test("PA27 concurrencia: dos despachos simultáneos del mismo vale → uno 201 y otro 409, un solo descuento", async () => {
  const lote = `CON-${SUFIJO}`;
  await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", { fecha: HOY, tipo_movimiento: "REABASTECIMIENTO", explosivo: "AMEX", cantidad: 100, lote });
  const v = await jefe.llamar(M(vales), "POST", "/api/vales", {
    numero_vale: `V-${SUFIJO}-C1`, fecha_vale: HOY, turno: "DIA", labor: "Rampa 4", detalle: [{ explosivo: "AMEX", cantidad: 30, lote }],
  });
  assert.equal(v.status, 201);
  const otroPolvorin = new Cliente("polvorin");
  await otroPolvorin.entrar();
  const [a, b] = await Promise.all([
    polvorin.llamar(M(despachos), "POST", "/api/despachos", { vale_id: v.json.vale_id }),
    otroPolvorin.llamar(M(despachos), "POST", "/api/despachos", { vale_id: v.json.vale_id }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  assert.equal(await saldo("AMEX", lote), 70);
  estado.loteConcurrencia = lote;
});

test("PA28 concurrencia: dos vales compiten por el mismo saldo → solo uno se despacha y el saldo nunca queda negativo", async () => {
  const lote = estado.loteConcurrencia; // saldo 70
  const ids: number[] = [];
  for (const n of ["C2", "C3"]) {
    const v = await jefe.llamar(M(vales), "POST", "/api/vales", {
      numero_vale: `V-${SUFIJO}-${n}`, fecha_vale: HOY, turno: "NOCHE", labor: "Rampa 4", detalle: [{ explosivo: "AMEX", cantidad: 50, lote }],
    });
    ids.push(v.json.vale_id);
  }
  const otroPolvorin = new Cliente("polvorin");
  await otroPolvorin.entrar();
  const r = await Promise.all([
    polvorin.llamar(M(despachos), "POST", "/api/despachos", { vale_id: ids[0] }),
    otroPolvorin.llamar(M(despachos), "POST", "/api/despachos", { vale_id: ids[1] }),
  ]);
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409]);
  assert.equal(await saldo("AMEX", lote), 20);
});

test("PA29 concurrencia: dos aprobaciones simultáneas del mismo ajuste → un solo movimiento", async () => {
  const c = await polvorin.llamar(M(conciliacion), "POST", "/api/conciliacion", { fecha: HOY, explosivo: "AMEX", lote: estado.loteConcurrencia, stock_fisico: 18 });
  assert.equal(c.status, 201);
  const r = await Promise.all([
    supervisor.llamar(M(ajustar), "POST", "/api/conciliacion/ajustar", { conciliacion_id: c.json.conciliacion_id }),
    supervisor2.llamar(M(ajustar), "POST", "/api/conciliacion/ajustar", { conciliacion_id: c.json.conciliacion_id }),
  ]);
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409]);
  assert.equal(await saldo("AMEX", estado.loteConcurrencia), 18);
  const n = await db.uno<{ n: number }>(`SELECT COUNT(*) AS n FROM movimiento_inventario WHERE conciliacion_id = ?`, c.json.conciliacion_id);
  assert.equal(Number(n?.n), 1);
});

test("PA30 desactivar una cuenta cierra sus sesiones (401 inmediato)", async () => {
  const d1 = await admin.llamar(M(adminUsuarios), "PATCH", "/api/admin/usuarios", { id: estado.idSupervisor2, accion: "desactivar" });
  assert.equal(d1.status, 200, JSON.stringify(d1.json));
  assert.equal((await supervisor2.llamar(M(conciliacion), "GET", "/api/conciliacion")).status, 401);
});

/* Ciclo de vida del vale (PA31–PA32)                                   */

test("PA31 anular: solo un vale pendiente, con motivo, por quien lo pidió o un supervisor; no se despacha después", async () => {
  const v = await jefe.llamar(M(vales), "POST", "/api/vales", {
    numero_vale: `V-${SUFIJO}-A1`, fecha_vale: HOY, turno: "DIA", labor: "Rampa 5", detalle: [{ explosivo: "AMEX", cantidad: 1, lote: estado.loteConcurrencia }],
  });
  const id = v.json.vale_id;
  assert.equal((await polvorin.llamar(M(estadoVale), "POST", "/api/vales/estado", { vale_id: id, accion: "ANULAR", motivo: "Cambio de diagrama" })).status, 403);
  assert.equal((await jefe.llamar(M(estadoVale), "POST", "/api/vales/estado", { vale_id: id, accion: "ANULAR", motivo: "" })).status, 400);
  const ok = await jefe.llamar(M(estadoVale), "POST", "/api/vales/estado", { vale_id: id, accion: "ANULAR", motivo: "Cambio de diagrama de disparo" });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.vale.estado, "ANULADO");
  assert.equal((await polvorin.llamar(M(despachos), "POST", "/api/despachos", { vale_id: id })).status, 409);
  // Un vale despachado no se anula (su material ya salió): se corrige con devolución.
  const desp = await supervisor.llamar(M(estadoVale), "POST", "/api/vales/estado", { vale_id: estado.valeId, accion: "ANULAR", motivo: "Intento indebido" });
  assert.equal(desp.status, 409);
  assert.equal(desp.json.codigo, "TRANSICION_INVALIDA");
  const audit = await db.uno<{ n: number }>(`SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'ANULAR_VALE' AND registro_id = ?`, id);
  assert.equal(Number(audit?.n), 1);
});

test("PA32 cerrar: el polvorín cierra un vale despachado y desde ahí no admite devoluciones", async () => {
  assert.equal((await jefe.llamar(M(estadoVale), "POST", "/api/vales/estado", { vale_id: estado.valeId, accion: "CERRAR" })).status, 403);
  const c = await polvorin.llamar(M(estadoVale), "POST", "/api/vales/estado", { vale_id: estado.valeId, accion: "CERRAR" });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.equal(c.json.vale.estado, "CERRADO");
  const dev = await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", {
    fecha: HOY, tipo_movimiento: "DEVOLUCION", explosivo: "EMULNOR 3000", cantidad: 1, lote: LOTE_EMU, vale_id: estado.valeId,
  });
  assert.equal(dev.status, 409);
  assert.match(dev.json.error, /cerrado/);
  assert.equal((await polvorin.llamar(M(estadoVale), "POST", "/api/vales/estado", { vale_id: estado.valeId, accion: "CERRAR" })).status, 409);
});

test("PA33 trazabilidad: el responsable es siempre la persona de la sesión; otro nombre informado queda como nota", async () => {
  const r = await polvorin.llamar(M(movimientos), "POST", "/api/movimientos", {
    fecha: HOY, tipo_movimiento: "REABASTECIMIENTO", explosivo: "AMEX", cantidad: 5, lote: estado.loteConcurrencia,
    responsable: "Nombre Suplantado", observacion: "Guía 778",
  });
  assert.equal(r.status, 201);
  const lista = (await polvorin.llamar(M(movimientos), "GET", "/api/movimientos")).json.datos;
  const m = lista.find((x: Json) => x.id === r.json.movimiento_id);
  assert.equal(m.responsable, "Encargado Polvorín Demo");
  assert.equal(m.usuario_id, "USR-002");
  assert.match(m.observacion, /Guía 778.*Responsable informado: Nombre Suplantado/);
  // El despacho registra a quien despacha, no al supervisor del vale ni un texto del cliente.
  const desp = lista.filter((x: Json) => x.vale_id === estado.valeId && x.tipo_movimiento === "DESPACHO");
  assert.ok(desp.length > 0 && desp.every((x: Json) => x.responsable === "Encargado Polvorín Demo"));
  // Trazabilidad completa: cada despacho responde explosivo, lote, quién, cuándo y a qué labor.
  assert.ok(desp.every((x: Json) => x.explosivo && x.lote && x.fecha && x.labor === "O'HIGGINS 2" && x.nivel === "N-120" && x.numero_vale === estado.numeroVale));
});

/* Origen del dato en panel y reporte (PA34–PA35)                       */

test("PA34 panel y reporte informan el origen del dato desde el DW (no un texto fijo)", async () => {
  // No se vacía el registro: lo sincronizado en PA20 sirve después a scripts/pruebas-dw-v2.
  const desde = llamadasDatabricks().length;
  const d = await supervisor.llamar(M(dashFiltrado), "GET", "/api/dashboard/filtrado?anio=2026&mes=10&turno=DIA");
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.ok(d.json.origen_datos, "origen_datos presente");
  assert.equal(d.json.origen_datos.clasificacion, "SIN_DATOS"); // el simulador no devuelve filas
  const consulta = llamadasDatabricks().slice(desde).find((l) => /GROUP BY COALESCE\(fc\.tipo_dato/.test(l.sql));
  assert.ok(consulta, "consulta agrupada por tipo_dato");
  assert.equal(consulta!.params?.turno, "DIA"); // mismo filtro que los indicadores, como parámetro
  const r = await supervisor.llamar(M(reporteMensual), "GET", "/api/reportes/mensual?anio=2026&mes=10");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.notEqual(r.json.metadata.tipo_datos, "PROTOTIPO_VALIDACION");
  assert.equal(r.json.metadata.origen_datos.clasificacion, "SIN_DATOS");
  // Año o mes no enteros no llegan al SQL.
  const desde2 = llamadasDatabricks().length;
  await supervisor.llamar(M(reporteMensual), "GET", "/api/reportes/mensual?anio=2026&mes=1%20OR%201%3D1");
  assert.ok(llamadasDatabricks().slice(desde2).every((l) => !l.sql.includes("OR 1=1")));
  assert.equal((await jefe.llamar(M(dashFiltrado), "GET", "/api/dashboard/filtrado?anio=2026")).status, 403);
});

test("PA35 clasificación del origen: operacional, sintético, mixto y sin datos", () => {
  const op = resumirOrigen([{ tipo_dato: "OPERACIONAL_MINEBLAST", lineas: 4, cantidad: 10 }]);
  assert.equal(op.clasificacion, "OPERACIONAL");
  const sin = resumirOrigen([{ tipo_dato: "SINTETICO_VALIDACION", lineas: 9, cantidad: 1 }]);
  assert.equal(sin.clasificacion, "SINTETICO");
  assert.match(textoOrigen(sin), /sintéticos.*No corresponden a la operación real/);
  const mix = resumirOrigen([{ tipo_dato: "OPERACIONAL_MINEBLAST", lineas: 2 }, { tipo_dato: null, lineas: 3 }]);
  assert.equal(mix.clasificacion, "MIXTO");
  assert.equal(mix.lineas_sinteticas, 3); // sin clasificar cuenta como no operacional
  assert.equal(resumirOrigen([]).clasificacion, "SIN_DATOS");
  assert.equal(resumirOrigen(null).clasificacion, "SIN_DATOS");
});

/* PA36 · Clave pública del prototipo                                  */

test("PA36 una cuenta con la clave pública del prototipo solo puede usarse para fijar una nueva", async () => {
  // Simula una base creada con la versión anterior, cuya clave figuraba en la documentación.
  await db.ejecutar(`UPDATE usuario SET password_hash = ?, debe_cambiar_password = 0 WHERE usuario = 'polvorin'`, hashPassword("mineblast123"));
  const p = new Cliente("polvorin");
  await p.entrar("mineblast123");
  const r = await p.llamar(M(inventario), "GET", "/api/inventario");
  assert.equal(r.status, 403, JSON.stringify(r.json));
  assert.equal(r.json.codigo, "CAMBIO_PASSWORD");
  const fila = await db.uno<{ debe_cambiar_password: number }>(`SELECT debe_cambiar_password FROM usuario WHERE usuario = 'polvorin'`);
  assert.equal(fila?.debe_cambiar_password, 1);
  const aud = await db.uno<{ n: number }>(`SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'CAMBIO_OBLIGADO' AND usuario = 'polvorin'`);
  assert.ok(Number(aud?.n) >= 1, "queda en la auditoría");
  // No se puede volver a fijar la misma clave.
  const mismo = await p.llamar(M(password), "POST", "/api/auth/password", { actual: "mineblast123", nueva: "mineblast123", confirmacion: "mineblast123" });
  assert.equal(mismo.status, 400, JSON.stringify(mismo.json));
});

/* PA37 · Supervisor elegido de la lista de cuentas registradas */

test("PA37 el supervisor del vale se elige entre las cuentas registradas; un nombre escrito a mano se rechaza", async () => {
  const lista = await jefe.llamar(M(supervisores), "GET", "/api/vales/supervisores");
  assert.equal(lista.status, 200, JSON.stringify(lista.json));
  const nombres = lista.json.datos.map((s: Json) => s.nombre);
  const fila = await db.uno<{ nombre: string }>(`SELECT nombre FROM usuario WHERE usuario = 'supervisor'`);
  assert.ok(fila && nombres.includes(fila.nombre), "la lista incluye la cuenta de supervisor");
  assert.equal((await polvorin.llamar(M(supervisores), "GET", "/api/vales/supervisores")).status, 403);

  const base = { fecha_vale: HOY, turno: "DIA", labor: "L1", detalle: [{ explosivo: "EMULNOR 3000", cantidad: 1 }] };
  const elegido = await jefe.llamar(M(vales), "POST", "/api/vales", { ...base, numero_vale: `V-${SUFIJO}-S1`, supervisor: fila!.nombre });
  assert.equal(elegido.status, 201, JSON.stringify(elegido.json));
  const guardado = await db.uno<{ supervisor: string }>(`SELECT supervisor FROM vale WHERE id = ?`, elegido.json.vale_id);
  assert.equal(guardado?.supervisor, fila!.nombre);

  const escrito = await jefe.llamar(M(vales), "POST", "/api/vales", { ...base, numero_vale: `V-${SUFIJO}-S2`, supervisor: "Nombre Inventado" });
  assert.equal(escrito.status, 400, JSON.stringify(escrito.json));
  assert.match(escrito.json.error, /no está registrado/);
});
