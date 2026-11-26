import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";

import { requerirPermiso } from "@/lib/autorizacion";
import { idTipoMovimiento } from "@/lib/catalogo";
import db from "@/lib/database";
import { detalleError } from "@/lib/errores";
import {
  ErrorNegocio,
  SQL_MOVIMIENTOS,
  responsableYObservacion,
  auditar,
  encolar,
  explosivoPorNombre,
  fijarSaldo,
  lotePorCodigo,
  obtenerOCrearLote,
  saldoLote,
  validarUnidad,
} from "@/lib/operacion";
import { problemaEnEntrada } from "@/lib/validacion";

export async function GET(request: NextRequest) {
  const { respuesta: denegado } = await requerirPermiso(request, "VER_INVENTARIO");
  if (denegado) return denegado;

  try {
    const movimientos = await db.todos(`${SQL_MOVIMIENTOS} ORDER BY m.id DESC`);
    return NextResponse.json({ datos: movimientos });
  } catch (error) {
    console.error("Error GET /api/movimientos:", error);
    return NextResponse.json({ error: "No fue posible obtener los movimientos." }, { status: 500 });
  }
}

/*
 * Movimientos manuales (D20). Solo dos tipos se registran aquí:
 *   - REABASTECIMIENTO: ingreso de un lote del proveedor (crea el lote si es nuevo);
 *   - DEVOLUCION: retorno de material de un vale despachado, ligado a la
 *     línea (vale_id, nro_linea) y limitado a lo despachado menos lo ya devuelto.
 * El DESPACHO sale solo desde /api/despachos (por línea de vale) y los
 * AJUSTES solo desde /api/conciliacion/ajustar (ligados a la conciliación);
 * así ningún movimiento queda sin su documento de origen.
 */
export async function POST(request: NextRequest) {
  const { usuario: sesion, respuesta: denegado } = await requerirPermiso(request, "REABASTECER", "REGISTRAR_DEVOLUCION");
  if (denegado) return denegado;

  try {
    const body = await request.json();
    const problemaEntrada = problemaEnEntrada(body);
    if (problemaEntrada) {
      return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });
    }

    if (!body.fecha || !body.tipo_movimiento || !body.explosivo || !body.cantidad) {
      return NextResponse.json({ error: "Fecha, tipo de movimiento, explosivo y cantidad son obligatorios." }, { status: 400 });
    }

    const cantidad = Number(body.cantidad);
    if (!Number.isFinite(cantidad) || cantidad <= 0) {
      return NextResponse.json({ error: "La cantidad debe ser mayor a cero." }, { status: 400 });
    }

    const tipo = String(body.tipo_movimiento).toUpperCase();
    if (tipo === "DESPACHO") {
      return NextResponse.json(
        { error: "El despacho se registra desde el vale (Despachos), una salida por cada línea.", codigo: "TIPO_NO_MANUAL" },
        { status: 400 }
      );
    }
    if (tipo === "AJUSTE_ENTRADA" || tipo === "AJUSTE_SALIDA") {
      return NextResponse.json(
        { error: "Los ajustes se generan desde una conciliación con diferencia, autorizada por el supervisor.", codigo: "TIPO_NO_MANUAL" },
        { status: 400 }
      );
    }
    if (tipo !== "REABASTECIMIENTO" && tipo !== "DEVOLUCION") {
      return NextResponse.json({ error: "Tipo de movimiento no válido." }, { status: 400 });
    }

    const permiso = tipo === "REABASTECIMIENTO" ? "REABASTECER" : "REGISTRAR_DEVOLUCION";
    if (!sesion.permisos.includes(permiso)) {
      return NextResponse.json(
        { error: "Tu perfil no tiene permiso para registrar este tipo de movimiento.", codigo: "SIN_PERMISO" },
        { status: 403 }
      );
    }

    if (!String(body.lote ?? "").trim()) {
      return NextResponse.json({ error: "El lote es obligatorio para mantener la trazabilidad del inventario." }, { status: 400 });
    }

    const resultado = await db.transaccion(async () => {
      const e = await explosivoPorNombre(body.explosivo);
      validarUnidad(e, body.unidad);
      const registroUuid = randomUUID();
      let loteId: number;
      let valeId: number | null = null;
      let nroLinea: number | null = null;
      let documento = body.documento_referencia || null;

      if (tipo === "REABASTECIMIENTO") {
        loteId = (await obtenerOCrearLote(e.id, body.lote, body.proveedor, body.fecha_vencimiento)).id;
      } else {
        const lote = await lotePorCodigo(e.id, body.lote);
        if (!lote) throw new ErrorNegocio(400, `El lote ${String(body.lote).trim()} no existe para ${e.nombre}.`);
        loteId = lote.id;

        // La devolución debe indicar el vale despachado (por id o por número).
        const vale = body.vale_id
          ? await db.uno<{ id: number; numero_vale: string; estado: string }>(`SELECT id, numero_vale, estado FROM vale WHERE id = ?`, Number(body.vale_id))
          : body.numero_vale
            ? await db.uno<{ id: number; numero_vale: string; estado: string }>(`SELECT id, numero_vale, estado FROM vale WHERE numero_vale = ?`, String(body.numero_vale).trim())
            : undefined;
        if (!vale) throw new ErrorNegocio(400, "La devolución debe indicar un vale existente (vale_id o numero_vale).", "VALE_REQUERIDO");
        if (vale.estado === "CERRADO") throw new ErrorNegocio(409, `El vale ${vale.numero_vale} está cerrado y ya no admite devoluciones.`);
        if (vale.estado !== "DESPACHADO") throw new ErrorNegocio(409, `El vale ${vale.numero_vale} no está despachado; no hay material que devolver.`);

        const linea = await db.uno<{ nro_linea: number; cantidad_despachada: number | null; cantidad_devuelta: number }>(
          `SELECT nro_linea, cantidad_despachada, cantidad_devuelta FROM vale_detalle
            WHERE vale_id = ? AND explosivo_id = ? AND lote_id = ?
              ${body.nro_linea ? "AND nro_linea = ?" : ""}
            ORDER BY nro_linea LIMIT 1${db.paraActualizar}`,
          ...(body.nro_linea ? [vale.id, e.id, loteId, Number(body.nro_linea)] : [vale.id, e.id, loteId])
        );
        if (!linea) throw new ErrorNegocio(400, `El vale ${vale.numero_vale} no tiene una línea de ${e.nombre}, lote ${String(body.lote).trim()}.`);
        const disponible = Number(linea.cantidad_despachada ?? 0) - Number(linea.cantidad_devuelta ?? 0);
        if (cantidad > disponible) {
          throw new ErrorNegocio(
            409,
            "La devolución supera lo despachado en esa línea.",
            `Despachado ${Number(linea.cantidad_despachada ?? 0)} ${e.unidad}, ya devuelto ${Number(linea.cantidad_devuelta)} ${e.unidad}; máximo a devolver ${disponible} ${e.unidad}.`
          );
        }
        await db.ejecutar(
          `UPDATE vale_detalle SET cantidad_devuelta = cantidad_devuelta + ?, sincronizado = 0, fecha_sincronizacion = NULL
            WHERE vale_id = ? AND nro_linea = ?`,
          cantidad,
          vale.id,
          linea.nro_linea
        );
        valeId = vale.id;
        nroLinea = linea.nro_linea;
        documento = documento ?? vale.numero_vale;
      }

      const resp = responsableYObservacion(sesion, body.responsable, body.observacion);
      const saldo = (await saldoLote(loteId)) ?? 0;
      const nuevoStock = saldo + cantidad;

      const movimientoId = await db.insertar(
        `INSERT INTO movimiento_inventario (registro_uuid, fecha, tipo_movimiento_id, lote_id, cantidad, vale_id, nro_linea,
                                            usuario_id, responsable, observacion, documento_referencia, fuente_origen, sincronizado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MINEBLAST_APP', 0)`,
        registroUuid,
        body.fecha,
        idTipoMovimiento(tipo),
        loteId,
        cantidad,
        valeId,
        nroLinea,
        sesion.id,
        resp.responsable,
        resp.observacion,
        documento
      );
      await fijarSaldo(loteId, nuevoStock);
      await encolar("MOVIMIENTO_INVENTARIO", movimientoId, registroUuid);
      if (valeId) {
        const v = await db.uno<{ registro_uuid: string }>(`SELECT registro_uuid FROM vale WHERE id = ?`, valeId);
        await db.ejecutar(`UPDATE vale SET sincronizado = 0, fecha_sincronizacion = NULL WHERE id = ?`, valeId);
        await encolar("VALE", valeId, v!.registro_uuid);
      }
      await auditar(
        sesion.usuario,
        tipo,
        "INVENTARIO",
        movimientoId,
        `${tipo}: ${cantidad} ${e.unidad} de ${e.nombre}, lote ${String(body.lote).trim().toUpperCase()}${valeId ? ` (vale ${documento}, línea ${nroLinea})` : ""}`
      );
      return { movimientoId, registroUuid, nuevoStock, valeId, nroLinea };
    });

    return NextResponse.json(
      {
        mensaje: "Movimiento registrado correctamente.",
        movimiento_id: resultado.movimientoId,
        registro_uuid: resultado.registroUuid,
        stock_actual: resultado.nuevoStock,
        vale_id: resultado.valeId,
        nro_linea: resultado.nroLinea,
        sincronizacion: "PENDIENTE",
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ErrorNegocio) {
      return NextResponse.json({ error: error.message, detalle: error.detalle }, { status: error.estado });
    }
    console.error("Error POST /api/movimientos:", error);
    return NextResponse.json({ error: "No fue posible registrar el movimiento.", detalle: detalleError(error) }, { status: 500 });
  }
}
