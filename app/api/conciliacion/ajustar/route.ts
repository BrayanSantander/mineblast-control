import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";

import { requerirPermiso } from "@/lib/autorizacion";
import { idTipoMovimiento } from "@/lib/catalogo";
import db from "@/lib/database";
import { detalleError } from "@/lib/errores";
import { ErrorNegocio, SQL_CONCILIACIONES, auditar, encolar, fijarSaldo, saldoLote } from "@/lib/operacion";
import { problemaEnEntrada } from "@/lib/validacion";

type Conciliacion = {
  id: number;
  registro_uuid: string;
  fecha: string;
  explosivo: string;
  lote: string;
  unidad: string;
  stock_sistema: number;
  stock_fisico: number;
  diferencia: number;
  responsable: string | null;
  estado: string;
  ajuste_generado: number;
  responsable_id: string | null;
};

/*
 * Ajuste de inventario a partir de una conciliación con diferencia.
 * El movimiento AJUSTE_ENTRADA/AJUSTE_SALIDA queda ligado a la conciliación
 * (conciliacion_id UNIQUE: un ajuste por conciliación) y la conciliación
 * guarda quién lo autorizó (autoriza_id).
 */
export async function POST(request: NextRequest) {
  const { usuario: sesion, respuesta: denegado } = await requerirPermiso(request, "GENERAR_AJUSTE");
  if (denegado) return denegado;

  try {
    const body = await request.json();
    const problemaEntrada = problemaEnEntrada(body);
    if (problemaEntrada) {
      return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });
    }

    const conciliacionId = Number(body.conciliacion_id);
    if (!Number.isInteger(conciliacionId) || conciliacionId <= 0) {
      return NextResponse.json({ error: "Debes indicar una conciliación válida." }, { status: 400 });
    }

    const resultado = await db.transaccion(async () => {
      const c = await db.uno<Conciliacion & { lote_id: number }>(
        `SELECT q.*, cc.lote_id FROM (${SQL_CONCILIACIONES}) q JOIN conciliacion cc ON cc.id = q.id WHERE q.id = ?`,
        conciliacionId
      );
      if (!c) throw new ErrorNegocio(404, "La conciliación no existe.");
      // Separación de funciones: quien hizo el conteo no autoriza su propio ajuste (aunque su rol tenga ambos permisos).
      if (c.responsable_id && c.responsable_id === sesion.id) {
        throw new ErrorNegocio(403, "Quien registró la conciliación no puede autorizar su ajuste. Debe aprobarlo otro supervisor.", "SEPARACION_FUNCIONES");
      }
      if (Number(c.ajuste_generado) === 1) throw new ErrorNegocio(409, "Esta conciliación ya tiene un ajuste generado.", "AJUSTE_DUPLICADO");

      const diferencia = Number(c.diferencia);
      if (diferencia === 0) throw new ErrorNegocio(400, "La conciliación no presenta diferencias y no requiere ajuste.");

      // Si el stock cambió desde el conteo, el ajuste ya no corresponde.
      const stockActual = await saldoLote(c.lote_id);
      if (stockActual === null) throw new ErrorNegocio(404, "El producto y lote ya no existen en inventario.");
      const stockConciliado = Number(c.stock_sistema);
      if (stockActual !== stockConciliado) {
        throw new ErrorNegocio(
          409,
          "El inventario cambió después de realizar la conciliación.",
          `La conciliación se realizó con ${stockConciliado} ${c.unidad}, pero actualmente existen ${stockActual} ${c.unidad}. Debes realizar una nueva conciliación.`
        );
      }

      // Solo la primera aprobación marca la conciliación; una segunda simultánea no genera nada.
      const marca = await db.ejecutar(
        `UPDATE conciliacion SET ajuste_generado = 1, estado = 'AJUSTADA', autoriza_id = ?, sincronizado = 0, fecha_sincronizacion = NULL
          WHERE id = ? AND ajuste_generado = 0`,
        sesion.id,
        c.id
      );
      if (marca.cambios === 0) throw new ErrorNegocio(409, "Esta conciliación ya tiene un ajuste generado.", "AJUSTE_DUPLICADO");

      const tipoMovimiento = diferencia > 0 ? "AJUSTE_ENTRADA" : "AJUSTE_SALIDA";
      const cantidadAjuste = Math.abs(diferencia);
      const nuevoStock = Number(c.stock_fisico);
      const movimientoUuid = randomUUID();

      const movimientoId = await db.insertar(
        `INSERT INTO movimiento_inventario (registro_uuid, fecha, tipo_movimiento_id, lote_id, cantidad, conciliacion_id, usuario_id,
                                            responsable, observacion, documento_referencia, fuente_origen, sincronizado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MINEBLAST_APP', 0)`,
        movimientoUuid,
        c.fecha,
        idTipoMovimiento(tipoMovimiento),
        c.lote_id,
        cantidadAjuste,
        c.id,
        sesion.id,
        sesion.nombre, // quien autoriza es la persona de la sesión
        `Ajuste generado por conciliación de inventario #${c.id}`,
        `CONCILIACION-${c.id}`
      );
      await fijarSaldo(c.lote_id, nuevoStock);
      await encolar("MOVIMIENTO_INVENTARIO", movimientoId, movimientoUuid);
      await encolar("CONCILIACION", c.id, c.registro_uuid);
      await auditar(
        sesion.usuario,
        "AJUSTE_CONCILIACION",
        "CONCILIACION",
        c.id,
        `${tipoMovimiento}: ${cantidadAjuste} ${c.unidad} de ${c.explosivo}, lote ${c.lote}. Stock anterior ${stockActual}, nuevo stock ${nuevoStock}.`
      );
      return { c, movimientoId, movimientoUuid, tipoMovimiento, cantidadAjuste, stockActual, nuevoStock };
    });

    return NextResponse.json(
      {
        mensaje: "Ajuste de inventario generado correctamente.",
        conciliacion_id: resultado.c.id,
        movimiento_id: resultado.movimientoId,
        movimiento_uuid: resultado.movimientoUuid,
        tipo_movimiento: resultado.tipoMovimiento,
        cantidad_ajuste: resultado.cantidadAjuste,
        stock_anterior: resultado.stockActual,
        stock_actual: resultado.nuevoStock,
        estado: "AJUSTADA",
        sincronizacion: "PENDIENTE",
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ErrorNegocio) {
      const codigo = error.detalle === "AJUSTE_DUPLICADO" || error.detalle === "SEPARACION_FUNCIONES" ? error.detalle : undefined;
      return NextResponse.json({ error: error.message, detalle: codigo ? undefined : error.detalle, codigo }, { status: error.estado });
    }
    console.error("Error POST /api/conciliacion/ajustar:", error);
    return NextResponse.json({ error: "No fue posible generar el ajuste.", detalle: detalleError(error) }, { status: 500 });
  }
}
