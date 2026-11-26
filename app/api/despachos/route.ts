import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";

import { requerirPermiso } from "@/lib/autorizacion";
import { idTipoMovimiento } from "@/lib/catalogo";
import db from "@/lib/database";
import { detalleError } from "@/lib/errores";
import { ErrorNegocio, SQL_LINEAS, SQL_VALES, auditar, encolar, fijarSaldo, saldoLote } from "@/lib/operacion";
import { problemaEnEntrada } from "@/lib/validacion";

type Vale = { id: number; registro_uuid: string; numero_vale: string; fecha_vale: string; labor: string; estado: string; solicitante_id: string | null };
type Linea = { nro_linea: number; explosivo: string; cantidad: number; unidad: string; lote: string | null; lote_id: number | null };

const DESPACHO = idTipoMovimiento("DESPACHO");

/*
 * Despacho de un vale: una salida por línea, ligada a la línea con la clave
 * compuesta (vale_id, nro_linea). Todo o nada dentro de una transacción.
 */
export async function POST(request: NextRequest) {
  const { usuario: sesion, respuesta: denegado } = await requerirPermiso(request, "DESPACHAR_VALE");
  if (denegado) return denegado;

  try {
    const body = await request.json();
    const problemaEntrada = problemaEnEntrada(body);
    if (problemaEntrada) {
      return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });
    }

    const valeId = Number(body.vale_id);
    if (!Number.isInteger(valeId) || valeId <= 0) {
      return NextResponse.json({ error: "Debes seleccionar un vale válido." }, { status: 400 });
    }

    const vale = await db.uno<Vale>(`${SQL_VALES} WHERE v.id = ?`, valeId);
    if (!vale) return NextResponse.json({ error: "El vale seleccionado no existe." }, { status: 404 });

    // Separación de funciones: quien solicitó el vale no lo despacha.
    if (vale.solicitante_id && vale.solicitante_id === sesion.id) {
      return NextResponse.json({ error: "Quien solicitó el vale no puede despacharlo.", codigo: "SEPARACION_FUNCIONES" }, { status: 403 });
    }

    const movimientos = await db.transaccion(async () => {
      // Bloquea el vale: dos tablets que despachan el mismo vale quedan en fila y la segunda recibe 409.
      await db.ejecutar(`UPDATE vale SET actualizado_en = actualizado_en WHERE id = ?`, vale.id);
      const ya = await db.uno<{ total: number }>(
        `SELECT COUNT(*) AS total FROM movimiento_inventario WHERE vale_id = ? AND tipo_movimiento_id = ?`,
        vale.id,
        DESPACHO
      );
      if (Number(ya?.total) > 0 || vale.estado !== "PENDIENTE") throw new ErrorNegocio(409, "Este vale ya tiene un despacho registrado.");

      const lineas = await db.todos<Linea>(`${SQL_LINEAS} WHERE d.vale_id = ? ORDER BY d.nro_linea`, vale.id);
      if (lineas.length === 0) throw new ErrorNegocio(400, "El vale no contiene productos para despachar.");

      const creados: { registro_uuid: string; nro_linea: number; explosivo: string; cantidad: number; lote: string; stock_restante: number }[] = [];
      for (const l of lineas) {
        if (!l.lote_id || !l.lote) {
          throw new ErrorNegocio(
            400,
            `El producto ${l.explosivo} no tiene lote asociado.`,
            "Para realizar un despacho automático todos los productos del vale deben tener lote."
          );
        }
        const saldo = await saldoLote(l.lote_id);
        if (saldo === null) throw new ErrorNegocio(409, `No existe stock para ${l.explosivo}, lote ${l.lote}.`);
        const cantidad = Number(l.cantidad);
        if (saldo < cantidad) {
          throw new ErrorNegocio(
            409,
            `Stock insuficiente para ${l.explosivo}.`,
            `Lote ${l.lote}: disponible ${saldo} ${l.unidad}, solicitado ${cantidad} ${l.unidad}.`
          );
        }
        const nuevo = saldo - cantidad;
        const uuid = randomUUID();
        const movId = await db.insertar(
          `INSERT INTO movimiento_inventario (registro_uuid, fecha, tipo_movimiento_id, lote_id, cantidad, vale_id, nro_linea,
                                              usuario_id, responsable, observacion, documento_referencia, fuente_origen, sincronizado)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MINEBLAST_APP', 0)`,
          uuid,
          vale.fecha_vale,
          DESPACHO,
          l.lote_id,
          cantidad,
          vale.id,
          l.nro_linea,
          sesion.id,
          sesion.nombre, // quien despacha es la persona de la sesión
          `Despacho automático asociado al vale ${vale.numero_vale}, línea ${l.nro_linea}`,
          vale.numero_vale
        );
        await fijarSaldo(l.lote_id, nuevo);
        await db.ejecutar(
          `UPDATE vale_detalle SET cantidad_despachada = ?, sincronizado = 0, fecha_sincronizacion = NULL WHERE vale_id = ? AND nro_linea = ?`,
          cantidad,
          vale.id,
          l.nro_linea
        );
        await encolar("MOVIMIENTO_INVENTARIO", movId, uuid);
        creados.push({ registro_uuid: uuid, nro_linea: l.nro_linea, explosivo: l.explosivo, cantidad, lote: l.lote, stock_restante: nuevo });
      }

      await db.ejecutar(
        `UPDATE vale SET estado = 'DESPACHADO', sincronizado = 0, fecha_sincronizacion = NULL, actualizado_en = CURRENT_TIMESTAMP WHERE id = ?`,
        vale.id
      );
      await encolar("VALE", vale.id, vale.registro_uuid);
      await auditar(
        sesion.usuario,
        "DESPACHO_VALE",
        "VALE",
        vale.id,
        `Despacho automático del vale ${vale.numero_vale}. Productos despachados: ${creados.length}.`
      );
      return creados;
    });

    return NextResponse.json(
      {
        mensaje: "Despacho realizado correctamente.",
        vale: { id: vale.id, numero_vale: vale.numero_vale, estado: "DESPACHADO", labor: vale.labor },
        productos_despachados: movimientos.length,
        movimientos,
        sincronizacion: "PENDIENTE",
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ErrorNegocio) {
      return NextResponse.json({ error: error.message, detalle: error.detalle }, { status: error.estado });
    }
    console.error("Error realizando despacho:", error);
    return NextResponse.json({ error: "No fue posible realizar el despacho.", detalle: detalleError(error) }, { status: 500 });
  }
}
