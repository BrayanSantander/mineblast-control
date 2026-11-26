/*
 * MineBlast Control · Datos sintéticos para la demostración ES3
 *
 * Siembra una semana de operación ficticia usando los MISMOS Route Handlers
 * que la aplicación (con sus validaciones, transacciones, auditoría y cola
 * de envío), con las cuentas de demostración. Al final marca todo lo
 * sembrado con fuente_origen = 'SINTETICO_DEMO': el panel, el reporte y el
 * DW lo clasifican como sintético y nunca como operación real.
 *
 * Deja preparado para la demostración en vivo:
 *   - un vale PENDIENTE (DEMO-0107) para despacharlo frente a la comisión;
 *   - una conciliación con DIFERENCIA sin ajustar, para autorizarla;
 *   - vales despachados, uno cerrado, uno anulado, una devolución y un ajuste.
 *
 * Lo ejecuta scripts/demo/ejecutar.mjs (npm run demo:datos).
 */
import { randomUUID } from "node:crypto";

import { NextRequest } from "next/server";

import * as login from "../../app/api/auth/login/route";
import * as vales from "../../app/api/vales/route";
import * as estadoVale from "../../app/api/vales/estado/route";
import * as despachos from "../../app/api/despachos/route";
import * as movimientos from "../../app/api/movimientos/route";
import * as conciliacion from "../../app/api/conciliacion/route";
import * as ajustar from "../../app/api/conciliacion/ajustar/route";
import { db } from "../../lib/db";

const BASE = "http://localhost:3000";
const CLAVE = process.env.MINEBLAST_DEMO_CLAVE;
if (!CLAVE) throw new Error("Ejecute la siembra con «npm run demo:datos» (define la clave de las cuentas).");
type Modulo = Record<string, (r: NextRequest) => Promise<Response>>;
const M = (m: unknown) => m as Modulo;

class Cliente {
  cookie = "";
  constructor(public usuario: string) {}
  async llamar(mod: Modulo, metodo: string, ruta: string, body?: unknown) {
    const req = new NextRequest(BASE + ruta, {
      method: metodo,
      headers: { "content-type": "application/json", cookie: this.cookie, origin: BASE, host: "localhost:3000", "user-agent": "datos-demo" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const res = await mod[metodo](req);
    const sc = res.headers.get("set-cookie");
    if (sc && sc.includes("=")) this.cookie = sc.split(";")[0];
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  }
  async ok(mod: Modulo, metodo: string, ruta: string, body?: unknown) {
    const r = await this.llamar(mod, metodo, ruta, body);
    if (r.status >= 300) throw new Error(`${this.usuario} ${metodo} ${ruta} → ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  }
  async entrar() {
    await this.ok(M(login), "POST", "/api/auth/login", { usuario: this.usuario, password: CLAVE });
  }
}

const dia = (desplazamiento: number) => {
  const d = new Date();
  d.setDate(d.getDate() + desplazamiento);
  return d.toLocaleDateString("en-CA");
};

async function main() {
  const previos = await db.uno<{ n: number }>(`SELECT COUNT(*) AS n FROM vale`);
  if (Number(previos?.n) > 0 && process.env.MINEBLAST_DEMO_FORZAR !== "1") {
    throw new Error(`La base ya tiene ${previos?.n} vale(s). Los datos de demostración se siembran en una base nueva (o use MINEBLAST_DEMO_FORZAR=1).`);
  }

  const jefe = new Cliente("jefeturno");
  const polvorin = new Cliente("polvorin");
  const supervisor = new Cliente("supervisor");
  for (const c of [jefe, polvorin, supervisor]) await c.entrar();

  // 1. Ingresos de lotes (guías de despacho del proveedor)
  const LOTES = [
    { explosivo: "EMULNOR 3000", lote: "EMU-2611-A", cantidad: 1500, proveedor: "Proveedor Demo Explosivos S.A.", guia: "GD-DEMO-5501" },
    { explosivo: "AMEX", lote: "AMX-2611-B", cantidad: 2000, proveedor: "Proveedor Demo Explosivos S.A.", guia: "GD-DEMO-5502" },
    { explosivo: "PENTEX CILINDRICO 225", lote: "PEN-2611-C", cantidad: 400, proveedor: "Proveedor Demo Accesorios Ltda.", guia: "GD-DEMO-5503" },
    { explosivo: "DET NO ELECTRICO", lote: "DNE-2611-D", cantidad: 600, proveedor: "Proveedor Demo Accesorios Ltda.", guia: "GD-DEMO-5504" },
  ];
  for (const l of LOTES) {
    await polvorin.ok(M(movimientos), "POST", "/api/movimientos", {
      fecha: dia(-7), tipo_movimiento: "REABASTECIMIENTO", explosivo: l.explosivo, cantidad: l.cantidad, lote: l.lote,
      proveedor: l.proveedor, documento_referencia: l.guia, observacion: "Ingreso semanal (dato de demostración)",
    });
  }

  // 2. Una semana de vales: cada uno con emulsión o ANFO, booster y detonadores
  const LABORES = [
    { sector: "Sector Norte", labor: "GAL-120", nivel: "N-480" },
    { sector: "Sector Norte", labor: "GAL-122", nivel: "N-480" },
    { sector: "Sector Sur", labor: "RAMPA 3", nivel: "N-455" },
    { sector: "Sector Sur", labor: "XC-14", nivel: "N-455" },
  ];
  const creados: { id: number; numero: string }[] = [];
  for (let i = 0; i < 7; i++) {
    const lab = LABORES[i % LABORES.length];
    const numero = `DEMO-${String(101 + i).padStart(4, "0")}`;
    const principal = i % 2 === 0 ? { explosivo: "EMULNOR 3000", lote: "EMU-2611-A", cantidad: 120 + i * 10 } : { explosivo: "AMEX", lote: "AMX-2611-B", cantidad: 180 + i * 15 };
    const r = await jefe.ok(M(vales), "POST", "/api/vales", {
      registro_uuid: randomUUID(), numero_vale: numero, fecha_vale: dia(-6 + i), turno: i % 3 === 2 ? "NOCHE" : "DIA",
      sector: lab.sector, labor: lab.labor, nivel: lab.nivel, tipo: "Desarrollo", tipo_diagrama: "4x4", supervisor: "Supervisor Demo",
      detalle: [
        principal,
        { explosivo: "PENTEX CILINDRICO 225", lote: "PEN-2611-C", cantidad: 12 + i },
        { explosivo: "DET NO ELECTRICO", lote: "DNE-2611-D", cantidad: 24 + i * 2 },
      ],
    });
    creados.push({ id: r.vale_id, numero });
  }

  // 3. Despachos de los cinco primeros (el sexto se anula, el séptimo queda pendiente para la demo)
  for (const v of creados.slice(0, 5)) await polvorin.ok(M(despachos), "POST", "/api/despachos", { vale_id: v.id });

  // 4. Devolución de material no usado y cierre del vale
  await polvorin.ok(M(movimientos), "POST", "/api/movimientos", {
    fecha: dia(-6), tipo_movimiento: "DEVOLUCION", explosivo: "EMULNOR 3000", cantidad: 20, lote: "EMU-2611-A",
    numero_vale: creados[0].numero, observacion: "Sobrante del disparo (dato de demostración)",
  });
  await polvorin.ok(M(estadoVale), "POST", "/api/vales/estado", { vale_id: creados[0].id, accion: "CERRAR" });

  // 5. Anulación de un vale pendiente
  await jefe.ok(M(estadoVale), "POST", "/api/vales/estado", { vale_id: creados[5].id, accion: "ANULAR", motivo: "Cambio de diagrama de disparo (dato de demostración)" });

  // 6. Conciliación con diferencia ya ajustada por el supervisor
  const inv = await db.todos<{ lote: string; stock_actual: number }>(
    `SELECT l.codigo_lote AS lote, x.stock_actual FROM existencia x JOIN lote l ON l.id = x.lote_id`
  );
  const saldo = (lote: string) => Number(inv.find((x) => x.lote === lote)?.stock_actual ?? 0);
  const c1 = await polvorin.ok(M(conciliacion), "POST", "/api/conciliacion", {
    fecha: dia(-2), explosivo: "PENTEX CILINDRICO 225", lote: "PEN-2611-C", stock_fisico: saldo("PEN-2611-C") - 2, observacion: "Conteo semanal (dato de demostración)",
  });
  await supervisor.ok(M(ajustar), "POST", "/api/conciliacion/ajustar", { conciliacion_id: c1.conciliacion_id });
  // Conciliación sin diferencia
  await polvorin.ok(M(conciliacion), "POST", "/api/conciliacion", {
    fecha: dia(-1), explosivo: "EMULNOR 3000", lote: "EMU-2611-A", stock_fisico: saldo("EMU-2611-A"), observacion: "Conteo semanal (dato de demostración)",
  });
  // 7. Conciliación con diferencia pendiente de autorización (para la demo en vivo). Va sobre AMEX,
  //    que la demo no despacha: si el saldo del lote cambia antes de autorizar, el sistema exige un nuevo conteo.
  await polvorin.ok(M(conciliacion), "POST", "/api/conciliacion", {
    fecha: dia(0), explosivo: "AMEX", lote: "AMX-2611-B", stock_fisico: saldo("AMX-2611-B") - 5, observacion: "Conteo diario (dato de demostración)",
  });

  // 8. Todo lo sembrado queda marcado como sintético (no operacional)
  await db.transaccion(async () => {
    for (const t of ["vale", "movimiento_inventario", "conciliacion"]) {
      await db.ejecutar(`UPDATE ${t} SET fuente_origen = 'SINTETICO_DEMO' WHERE fuente_origen = 'MINEBLAST_APP'`);
    }
  });

  const resumen = await db.uno<{ vales: number; movs: number; conc: number }>(
    `SELECT (SELECT COUNT(*) FROM vale) AS vales, (SELECT COUNT(*) FROM movimiento_inventario) AS movs, (SELECT COUNT(*) FROM conciliacion) AS conc`
  );
  console.log(`Datos de demostración sembrados (fuente_origen = SINTETICO_DEMO):`);
  console.log(`  ${resumen?.vales} vales (5 despachados, 1 cerrado, 1 anulado, ${creados[6].numero} pendiente para despachar en vivo)`);
  console.log(`  ${resumen?.movs} movimientos (ingresos, despachos por línea, 1 devolución, 1 ajuste)`);
  console.log(`  ${resumen?.conc} conciliaciones (1 ajustada, 1 sin diferencia, 1 con diferencia pendiente de autorizar)`);
}

main()
  .catch((e) => {
    console.error("No se sembraron los datos:", e.message || e);
    process.exitCode = 1;
  })
  .finally(() => db.cerrar());
