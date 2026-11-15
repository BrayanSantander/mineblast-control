/*
 * MineBlast Control · Pruebas de la API (PA01–PA24)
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
import * as despachos from "../../app/api/despachos/route";
import * as movimientos from "../../app/api/movimientos/route";
import * as inventario from "../../app/api/inventario/route";
import * as conciliacion from "../../app/api/conciliacion/route";
import * as ajustar from "../../app/api/conciliacion/ajustar/route";
import * as sincronizacion from "../../app/api/sincronizacion/route";
import * as verificar from "../../app/api/auditoria/verificar/route";
import * as adminUsuarios from "../../app/api/admin/usuarios/route";
import { db } from "../../lib/db";
import { ipCliente } from "../../lib/ip-cliente";

const BASE = "http://localhost:3000";
const HOY = new Date().toISOString().slice(0, 10);
const SUFIJO = Date.now().toString(36).toUpperCase(); // permite repetir en la misma base
const LOTE_EMU = `EMU-${SUFIJO}`;
const LOTE_PEN = `PEN-${SUFIJO}`;

type Modulo = Record<string, (r: NextRequest) => Promise<Response>>;
type Resp = { status: number; json: any };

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
  async entrar(password = "mineblast123") {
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

const estado: Record<string, any> = {};

function llamadasDatabricks(): { sql: string; params?: Record<string, string> }[] {
  return ((globalThis as any).__mineblastDatabricks ??= []);
}

async function saldo(explosivo: string, lote: string): Promise<number> {
  const r = await polvorin.llamar(M(inventario), "GET", "/api/inventario");
  const f = r.json.datos.find((x: any) => x.explosivo === explosivo && x.lote === lote);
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
  const v = g.json.datos.find((x: any) => x.id === estado.valeId);
  assert.equal(v.labor, "O'HIGGINS 2");
  assert.equal(v.turno, "DIA");
  assert.deepEqual(v.detalle.map((l: any) => l.nro_linea), [1, 2]);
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
  assert.deepEqual(r.json.movimientos.map((m: any) => m.nro_linea), [1, 2]);
  assert.equal(await saldo("EMULNOR 3000", LOTE_EMU), 380);
  assert.equal(await saldo("PENTEX CILINDRICO 225", LOTE_PEN), 30);
  const otra = await polvorin.llamar(M(despachos), "POST", "/api/despachos", { vale_id: estado.valeId });
  assert.equal(otra.status, 409);
  const movs = (await polvorin.llamar(M(movimientos), "GET", "/api/movimientos")).json.datos.filter((m: any) => m.vale_id === estado.valeId);
  assert.equal(movs.length, 2);
  assert.ok(movs.every((m: any) => m.tipo_movimiento === "DESPACHO" && m.vale_uuid === estado.uuidVale));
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
  const g = (await jefe.llamar(M(vales), "GET", "/api/vales")).json.datos.find((x: any) => x.id === v.json.vale_id);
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
  const linea = (await jefe.llamar(M(vales), "GET", "/api/vales?detalle=1")).json.datos.find((x: any) => x.id === estado.valeId).detalle[0];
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
  const fila = lista.find((x: any) => x.id === c.json.conciliacion_id);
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
