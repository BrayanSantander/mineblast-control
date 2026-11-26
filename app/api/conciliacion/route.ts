import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";

import { requerirPermiso } from "@/lib/autorizacion";
import db from "@/lib/database";
import { detalleError } from "@/lib/errores";
import { ErrorNegocio, SQL_CONCILIACIONES, auditar, encolar, explosivoPorNombre, lotePorCodigo, responsableYObservacion } from "@/lib/operacion";
import { problemaEnEntrada } from "@/lib/validacion";

export async function GET(request: NextRequest) {
  const { respuesta: denegado } = await requerirPermiso(request, "REGISTRAR_CONCILIACION", "GENERAR_AJUSTE");
  if (denegado) return denegado;

  try {
    const datos = await db.todos(`${SQL_CONCILIACIONES} ORDER BY c.id DESC`);
    return NextResponse.json({ datos });
  } catch (error) {
    console.error("Error GET /api/conciliacion:", error);
    return NextResponse.json({ error: "No fue posible obtener las conciliaciones." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { usuario: sesion, respuesta: denegado } = await requerirPermiso(request, "REGISTRAR_CONCILIACION");
  if (denegado) return denegado;

  try {
    const body = await request.json();
    const problemaEntrada = problemaEnEntrada(body);
    if (problemaEntrada) {
      return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });
    }

    if (!body.fecha || !body.explosivo || !body.lote || body.stock_fisico === undefined) {
      return NextResponse.json({ error: "Fecha, explosivo, lote y stock físico son obligatorios." }, { status: 400 });
    }

    const stockFisico = Number(body.stock_fisico);
    if (!Number.isFinite(stockFisico) || stockFisico < 0) {
      return NextResponse.json({ error: "El stock físico debe ser un número igual o mayor a cero." }, { status: 400 });
    }

    const resultado = await db.transaccion(async () => {
      let explosivo;
      try {
        explosivo = await explosivoPorNombre(body.explosivo);
      } catch {
        throw new ErrorNegocio(404, "No existe ese explosivo y lote en el inventario.");
      }
      const lote = await lotePorCodigo(explosivo.id, body.lote);
      const existencia = lote
        ? await db.uno<{ stock_actual: number }>(`SELECT stock_actual FROM existencia WHERE lote_id = ?`, lote.id)
        : undefined;
      if (!lote || !existencia) throw new ErrorNegocio(404, "No existe ese explosivo y lote en el inventario.");

      const stockSistema = Number(existencia.stock_actual);
      const diferencia = stockFisico - stockSistema;
      const estado = diferencia === 0 ? "CONCILIADO" : "DIFERENCIA";
      const registroUuid = randomUUID();
      const resp = responsableYObservacion(sesion, body.responsable, body.observacion);

      const conciliacionId = await db.insertar(
        `INSERT INTO conciliacion (registro_uuid, fecha, lote_id, stock_sistema, stock_fisico, diferencia, responsable_id,
                                   responsable, observacion, estado, ajuste_generado, fuente_origen, sincronizado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'MINEBLAST_APP', 0)`,
        registroUuid,
        body.fecha,
        lote.id,
        stockSistema,
        stockFisico,
        diferencia,
        sesion.id,
        resp.responsable,
        resp.observacion,
        estado
      );
      await encolar("CONCILIACION", conciliacionId, registroUuid);
      await auditar(
        sesion.usuario,
        "CONCILIACION_INVENTARIO",
        "CONCILIACION",
        conciliacionId,
        `Conciliación ${explosivo.nombre} lote ${lote.codigo_lote}: sistema ${stockSistema}, físico ${stockFisico}, diferencia ${diferencia}`
      );
      return { conciliacionId, registroUuid, stockSistema, diferencia, estado };
    });

    return NextResponse.json(
      {
        mensaje: "Conciliación registrada correctamente.",
        conciliacion_id: resultado.conciliacionId,
        registro_uuid: resultado.registroUuid,
        stock_sistema: resultado.stockSistema,
        stock_fisico: stockFisico,
        diferencia: resultado.diferencia,
        estado: resultado.estado,
        sincronizacion: "PENDIENTE",
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ErrorNegocio) {
      return NextResponse.json({ error: error.message, detalle: error.detalle }, { status: error.estado });
    }
    console.error("Error POST /api/conciliacion:", error);
    return NextResponse.json({ error: "No fue posible registrar la conciliación.", detalle: detalleError(error) }, { status: 500 });
  }
}
