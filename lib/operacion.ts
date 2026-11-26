/*
 * Operaciones comunes del modelo operacional v2.
 *
 * Las rutas reciben y entregan los mismos datos que en la v11 (nombre del
 * explosivo, código de lote, labor, turno…); este módulo traduce esos textos
 * a las claves de los catálogos y entrega las vistas desnormalizadas que
 * usan las pantallas y la sincronización con Databricks.
 */

import { randomUUID } from "node:crypto";

import db from "@/lib/database";
import { SECTOR_SIN_NOMBRE } from "@/lib/catalogo";

/* Error de negocio con estado HTTP: las rutas lo convierten en respuesta. */
export class ErrorNegocio extends Error {
  estado: number;
  detalle?: string;
  constructor(estado: number, mensaje: string, detalle?: string) {
    super(mensaje);
    this.name = "ErrorNegocio";
    this.estado = estado;
    this.detalle = detalle;
  }
}

const normal = (t: unknown) => String(t ?? "").trim().toUpperCase();

export type Explosivo = { id: number; nombre: string; unidad: string };

/* Busca el explosivo en el catálogo; si no existe o está inactivo, error 400. */
export async function explosivoPorNombre(nombre: unknown): Promise<Explosivo> {
  const n = normal(nombre);
  const e = await db.uno<Explosivo>(
    `SELECT e.id, e.nombre, u.codigo AS unidad FROM explosivo e JOIN unidad_medida u ON u.id = e.unidad_id
      WHERE e.nombre = ? AND e.activo = 1`,
    n
  );
  if (!e) throw new ErrorNegocio(400, `El explosivo «${String(nombre ?? "").trim()}» no está en el catálogo.`);
  return e;
}

/* La unidad informada, si viene, debe coincidir con la del catálogo (3FN: la unidad depende del explosivo). */
export function validarUnidad(e: Explosivo, unidad: unknown) {
  const u = normal(unidad);
  if (u && u !== e.unidad) {
    throw new ErrorNegocio(400, `${e.nombre} se controla en ${e.unidad}, no en ${u}.`, "Corrige la unidad o la cantidad.");
  }
}

export type Lote = { id: number; codigo_lote: string; explosivo_id: number };

export async function lotePorCodigo(explosivoId: number, codigo: unknown): Promise<Lote | undefined> {
  return db.uno<Lote>(`SELECT id, codigo_lote, explosivo_id FROM lote WHERE explosivo_id = ? AND codigo_lote = ?`, explosivoId, normal(codigo));
}

async function proveedorId(nombre: unknown): Promise<number | null> {
  const n = String(nombre ?? "").trim();
  if (!n) return null;
  await db.ejecutar(`INSERT INTO proveedor (razon_social) VALUES (?) ON CONFLICT DO NOTHING`, n);
  return (await db.uno<{ id: number }>(`SELECT id FROM proveedor WHERE razon_social = ?`, n))!.id;
}

/* Ingreso de un lote: lo crea si es nuevo (con su proveedor y vencimiento). */
export async function obtenerOCrearLote(explosivoId: number, codigo: unknown, proveedor?: unknown, vencimiento?: unknown): Promise<Lote> {
  const c = normal(codigo);
  if (!c) throw new ErrorNegocio(400, "El lote es obligatorio para mantener la trazabilidad del inventario.");
  const existente = await lotePorCodigo(explosivoId, c);
  if (existente) return existente;
  const venc = typeof vencimiento === "string" && /^\d{4}-\d{2}-\d{2}$/.test(vencimiento) ? vencimiento : null;
  await db.ejecutar(
    `INSERT INTO lote (explosivo_id, proveedor_id, codigo_lote, fecha_vencimiento) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    explosivoId,
    await proveedorId(proveedor),
    c,
    venc
  );
  return (await lotePorCodigo(explosivoId, c))!;
}

export async function turnoPorCodigo(codigo: unknown): Promise<number> {
  const t = await db.uno<{ id: number }>(`SELECT id FROM turno WHERE codigo = ?`, normal(codigo));
  if (!t) throw new ErrorNegocio(400, "El turno debe ser DIA o NOCHE.");
  return t.id;
}

/* Labor (con su sector y nivel): se crea la primera vez que se usa. */
export async function obtenerOCrearLabor(sector: unknown, labor: unknown, nivel: unknown): Promise<number> {
  const s = normal(sector) || SECTOR_SIN_NOMBRE;
  const l = normal(labor);
  const n = normal(nivel);
  if (!l) throw new ErrorNegocio(400, "La labor es obligatoria.");
  await db.ejecutar(`INSERT INTO sector (nombre) VALUES (?) ON CONFLICT DO NOTHING`, s);
  const sectorId = (await db.uno<{ id: number }>(`SELECT id FROM sector WHERE nombre = ?`, s))!.id;
  await db.ejecutar(`INSERT INTO labor (sector_id, nombre, nivel) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`, sectorId, l, n);
  return (await db.uno<{ id: number }>(`SELECT id FROM labor WHERE sector_id = ? AND nombre = ? AND nivel = ?`, sectorId, l, n))!.id;
}

/* Saldo de un lote, con bloqueo de fila dentro de la transacción (PostgreSQL). */
export async function saldoLote(loteId: number): Promise<number | null> {
  const f = await db.uno<{ stock_actual: number }>(`SELECT stock_actual FROM existencia WHERE lote_id = ?${db.paraActualizar}`, loteId);
  return f ? Number(f.stock_actual) : null;
}

export async function fijarSaldo(loteId: number, saldo: number) {
  const r = await db.ejecutar(`UPDATE existencia SET stock_actual = ?, actualizado_en = CURRENT_TIMESTAMP WHERE lote_id = ?`, saldo, loteId);
  if (r.cambios === 0) await db.ejecutar(`INSERT INTO existencia (lote_id, stock_actual) VALUES (?, ?)`, loteId, saldo);
}

/* Deja un registro en la cola de envío a la central (o lo reactiva si ya estaba). */
export async function encolar(entidad: "VALE" | "MOVIMIENTO_INVENTARIO" | "CONCILIACION", registroId: number, registroUuid: string) {
  const r = await db.ejecutar(
    `UPDATE cola_envio SET estado = 'PENDIENTE', intentos = 0, ultimo_error = NULL, sincronizado_en = NULL
      WHERE entidad = ? AND registro_uuid = ?`,
    entidad,
    registroUuid
  );
  if (r.cambios === 0) {
    await db.ejecutar(
      `INSERT INTO cola_envio (entidad, registro_id, registro_uuid, operacion, estado) VALUES (?, ?, ?, 'INSERT', 'PENDIENTE')`,
      entidad,
      registroId,
      registroUuid
    );
  }
}

/*
 * Responsable de un registro = la persona de la sesión (identidad verificada).
 * Si el formulario informa otro nombre (por ejemplo, quien hizo el conteo en
 * terreno), no reemplaza al responsable: se agrega a la observación.
 */
export function responsableYObservacion(sesion: { nombre: string }, informado: unknown, observacion: unknown) {
  const otro = String(informado ?? "").trim();
  const obs = String(observacion ?? "").trim();
  const nota = otro && otro.toUpperCase() !== sesion.nombre.toUpperCase() ? `Responsable informado: ${otro.slice(0, 120)}` : "";
  return { responsable: sesion.nombre, observacion: [obs, nota].filter(Boolean).join(". ") || null };
}

export async function auditar(usuario: string, accion: string, entidad: string, registroId: number | null, detalle: string) {
  await db.ejecutar(
    `INSERT INTO auditoria (registro_uuid, usuario, accion, entidad, registro_id, detalle) VALUES (?, ?, ?, ?, ?, ?)`,
    randomUUID(),
    usuario,
    accion,
    entidad,
    registroId,
    detalle
  );
}

/* ------------------------------------------------------------------ */
/* Consultas desnormalizadas (mismos campos que entregaba la v11)       */
/* ------------------------------------------------------------------ */

export const SQL_VALES = `
  SELECT v.id, v.registro_uuid, v.numero_vale, v.fecha_vale, v.fecha_disparo, t.codigo AS turno,
         CASE WHEN s.nombre = '${SECTOR_SIN_NOMBRE}' THEN NULL ELSE s.nombre END AS sector,
         l.nombre AS labor, NULLIF(l.nivel, '') AS nivel, v.tipo, v.tipo_diagrama, v.supervisor, v.estado,
         v.solicitante_id, v.fuente_origen, v.sincronizado, v.fecha_sincronizacion, v.creado_en, v.actualizado_en
    FROM vale v
    JOIN turno t ON t.id = v.turno_id
    JOIN labor l ON l.id = v.labor_id
    JOIN sector s ON s.id = l.sector_id`;

export const SQL_LINEAS = `
  SELECT d.vale_id, d.nro_linea, d.registro_uuid, v.registro_uuid AS vale_uuid, e.nombre AS explosivo,
         d.cantidad_solicitada AS cantidad, d.cantidad_despachada, d.cantidad_devuelta, u.codigo AS unidad,
         lo.codigo_lote AS lote, d.lote_id, d.explosivo_id, d.sincronizado, d.creado_en
    FROM vale_detalle d
    JOIN vale v ON v.id = d.vale_id
    JOIN explosivo e ON e.id = d.explosivo_id
    JOIN unidad_medida u ON u.id = e.unidad_id
    LEFT JOIN lote lo ON lo.id = d.lote_id`;

export const SQL_MOVIMIENTOS = `
  SELECT m.id, m.registro_uuid, m.fecha, tm.codigo AS tipo_movimiento, e.nombre AS explosivo, m.cantidad,
         u.codigo AS unidad, lo.codigo_lote AS lote, m.vale_id, m.nro_linea, v.registro_uuid AS vale_uuid, v.numero_vale,
         lb.nombre AS labor, NULLIF(lb.nivel, '') AS nivel,
         CASE WHEN sc.nombre = '${SECTOR_SIN_NOMBRE}' THEN NULL ELSE sc.nombre END AS sector,
         m.conciliacion_id, c.registro_uuid AS conciliacion_uuid, m.observacion, p.razon_social AS proveedor,
         m.documento_referencia, m.responsable, m.usuario_id, m.fuente_origen, m.sincronizado, m.fecha_sincronizacion, m.creado_en
    FROM movimiento_inventario m
    JOIN tipo_movimiento tm ON tm.id = m.tipo_movimiento_id
    JOIN lote lo ON lo.id = m.lote_id
    JOIN explosivo e ON e.id = lo.explosivo_id
    JOIN unidad_medida u ON u.id = e.unidad_id
    LEFT JOIN proveedor p ON p.id = lo.proveedor_id
    LEFT JOIN vale v ON v.id = m.vale_id
    LEFT JOIN labor lb ON lb.id = v.labor_id
    LEFT JOIN sector sc ON sc.id = lb.sector_id
    LEFT JOIN conciliacion c ON c.id = m.conciliacion_id`;

export const SQL_INVENTARIO = `
  SELECT x.lote_id AS id, e.nombre AS explosivo, lo.codigo_lote AS lote, u.codigo AS unidad, x.stock_actual,
         x.actualizado_en, f.nombre AS familia, lo.fecha_vencimiento, p.razon_social AS proveedor
    FROM existencia x
    JOIN lote lo ON lo.id = x.lote_id
    JOIN explosivo e ON e.id = lo.explosivo_id
    JOIN familia_explosivo f ON f.id = e.familia_id
    JOIN unidad_medida u ON u.id = e.unidad_id
    LEFT JOIN proveedor p ON p.id = lo.proveedor_id`;

export const SQL_CONCILIACIONES = `
  SELECT c.id, c.registro_uuid, c.fecha, e.nombre AS explosivo, lo.codigo_lote AS lote, u.codigo AS unidad,
         c.stock_sistema, c.stock_fisico, c.diferencia, c.responsable, c.responsable_id, c.autoriza_id, c.observacion,
         c.estado, c.ajuste_generado, c.fuente_origen, c.sincronizado, c.fecha_sincronizacion, c.creado_en
    FROM conciliacion c
    JOIN lote lo ON lo.id = c.lote_id
    JOIN explosivo e ON e.id = lo.explosivo_id
    JOIN unidad_medida u ON u.id = e.unidad_id`;
