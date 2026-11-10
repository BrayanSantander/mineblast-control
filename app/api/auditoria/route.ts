import { NextRequest, NextResponse } from "next/server";

import db from "@/lib/database";
import { requerirPermiso } from "@/lib/autorizacion";

/*
 * Consulta de la bitácora de auditoría (solo lectura).
 * Filtros opcionales: usuario, accion, entidad, desde, hasta (AAAA-MM-DD) y texto.
 */
export async function GET(request: NextRequest) {
  const { respuesta } = await requerirPermiso(request, "VER_AUDITORIA");
  if (respuesta) return respuesta;

  const p = request.nextUrl.searchParams;
  const condiciones: string[] = [];
  const valores: (string | number)[] = [];

  const usuario = p.get("usuario");
  const accion = p.get("accion");
  const entidad = p.get("entidad");
  const desde = p.get("desde");
  const hasta = p.get("hasta");
  const texto = p.get("texto");

  if (usuario) { condiciones.push("usuario = ?"); valores.push(usuario); }
  if (accion) { condiciones.push("accion = ?"); valores.push(accion); }
  if (entidad) { condiciones.push("entidad = ?"); valores.push(entidad); }
  if (desde && /^\d{4}-\d{2}-\d{2}$/.test(desde)) { condiciones.push("substr(fecha, 1, 10) >= ?"); valores.push(desde); }
  if (hasta && /^\d{4}-\d{2}-\d{2}$/.test(hasta)) { condiciones.push("substr(fecha, 1, 10) <= ?"); valores.push(hasta); }
  if (texto) { condiciones.push("LOWER(detalle) LIKE LOWER(?)"); valores.push(`%${texto}%`); }

  const where = condiciones.length ? `WHERE ${condiciones.join(" AND ")}` : "";
  const limite = Math.min(Math.max(Number(p.get("limite") ?? 200), 1), 1000);

  const datos = (await db.todos(`SELECT id, fecha, usuario, accion, entidad, registro_id, detalle FROM auditoria ${where} ORDER BY id DESC LIMIT ?`, ...valores, limite));

  const filtros = {
    usuarios: (await db.todos(`SELECT DISTINCT usuario FROM auditoria WHERE usuario IS NOT NULL ORDER BY usuario`)),
    acciones: (await db.todos(`SELECT DISTINCT accion FROM auditoria ORDER BY accion`)),
    entidades: (await db.todos(`SELECT DISTINCT entidad FROM auditoria ORDER BY entidad`)),
  };

  const total = ((await db.uno(`SELECT COUNT(*) AS n FROM auditoria ${where}`, ...valores)) as { n: number }).n;

  return NextResponse.json({ datos, total, filtros });
}
