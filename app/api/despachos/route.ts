import { NextRequest, NextResponse } from "next/server";
import { requerirPermiso } from "@/lib/autorizacion";
import { randomUUID } from "crypto";
import db from "@/lib/database";
import { detalleError } from "@/lib/errores";
import { problemaEnEntrada } from "@/lib/validacion";

type Vale = {
  id: number;
  registro_uuid: string;
  numero_vale: string;
  fecha_vale: string;
  labor: string;
  supervisor: string | null;
  estado: string;
};

type DetalleVale = {
  id: number;
  explosivo: string;
  cantidad: number;
  unidad: string | null;
  lote: string | null;
};

type Stock = {
  id: number;
  explosivo: string;
  lote: string;
  unidad: string | null;
  stock_actual: number;
};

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
      return NextResponse.json(
        {
          error: "Debes seleccionar un vale válido.",
        },
        {
          status: 400,
        }
      );
    }

    const vale = (await db.uno(`
        SELECT
          id,
          registro_uuid,
          numero_vale,
          fecha_vale,
          labor,
          supervisor,
          estado
        FROM vales
        WHERE id = ?
      `, valeId)) as Vale | undefined;

    if (!vale) {
      return NextResponse.json(
        {
          error: "El vale seleccionado no existe.",
        },
        {
          status: 404,
        }
      );
    }

    /*
     * Evitar despachar el mismo vale dos veces.
     */
    const despachoExistente = (await db.uno(`
        SELECT COUNT(*) AS total
        FROM movimientos_inventario
        WHERE vale_id = ?
          AND tipo_movimiento = 'DESPACHO'
      `, vale.id)) as { total: number };

    if (despachoExistente.total > 0) {
      return NextResponse.json(
        {
          error:
            "Este vale ya tiene un despacho registrado.",
        },
        {
          status: 409,
        }
      );
    }

    const detalles = (await db.todos(`
        SELECT
          id,
          explosivo,
          cantidad,
          unidad,
          lote
        FROM vale_detalle
        WHERE vale_id = ?
        ORDER BY id
      `, vale.id)) as DetalleVale[];

    if (detalles.length === 0) {
      return NextResponse.json(
        {
          error:
            "El vale no contiene productos para despachar.",
        },
        {
          status: 400,
        }
      );
    }

    /*
     * =====================================================
     * VALIDACIONES PREVIAS
     * =====================================================
     */

    for (const detalle of detalles) {
      if (!detalle.lote?.trim()) {
        return NextResponse.json(
          {
            error:
              `El producto ${detalle.explosivo} no tiene lote asociado.`,
            detalle:
              "Para realizar un despacho automático todos los productos del vale deben tener lote.",
          },
          {
            status: 400,
          }
        );
      }

      const stock = (await db.uno(`
          SELECT
            id,
            explosivo,
            lote,
            unidad,
            stock_actual
          FROM inventario
          WHERE explosivo = ?
            AND lote = ?
          LIMIT 1
        `, detalle.explosivo,
          detalle.lote)) as Stock | undefined;

      if (!stock) {
        return NextResponse.json(
          {
            error:
              `No existe stock para ${detalle.explosivo}, lote ${detalle.lote}.`,
          },
          {
            status: 409,
          }
        );
      }

      if (
        Number(stock.stock_actual) <
        Number(detalle.cantidad)
      ) {
        return NextResponse.json(
          {
            error:
              `Stock insuficiente para ${detalle.explosivo}.`,
            detalle:
              `Lote ${detalle.lote}: disponible ${stock.stock_actual} ${stock.unidad ?? ""}, solicitado ${detalle.cantidad} ${detalle.unidad ?? ""}.`,
          },
          {
            status: 409,
          }
        );
      }
    }

    /*
     * =====================================================
     * TRANSACCIÓN
     * =====================================================
     */

    const ejecutarDespacho = () => db.transaccion(async () => {
      const movimientosCreados: {
        registro_uuid: string;
        explosivo: string;
        cantidad: number;
        lote: string;
        stock_restante: number;
      }[] = [];

      /*
       * Bloquea el vale mientras dura la transacción y vuelve a comprobar que
       * no tenga despacho: dos tablets que despachan el mismo vale a la vez
       * quedan en fila y la segunda recibe 409.
       */
      await db.ejecutar(`UPDATE vales SET actualizado_en = actualizado_en WHERE id = ?`, vale.id);
      const yaDespachado = (await db.uno<{ total: number }>(
        `SELECT COUNT(*) AS total FROM movimientos_inventario WHERE vale_id = ? AND tipo_movimiento = 'DESPACHO'`,
        vale.id
      ))!;
      if (yaDespachado.total > 0) {
        throw new Error("STOCK|Este vale ya tiene un despacho registrado.");
      }

      for (const detalle of detalles) {
        const stock = (await db.uno(`
            SELECT
              id,
              stock_actual,
              unidad
            FROM inventario
            WHERE explosivo = ?
              AND lote = ?
            LIMIT 1${db.paraActualizar}
          `, detalle.explosivo,
            detalle.lote)) as
          | {
              id: number;
              stock_actual: number;
              unidad: string | null;
            }
          | undefined;

        if (!stock) {
          throw new Error(
            `STOCK|No existe stock para ${detalle.explosivo}.`
          );
        }

        const stockActual =
          Number(stock.stock_actual);

        const cantidad =
          Number(detalle.cantidad);

        if (cantidad > stockActual) {
          throw new Error(
            `STOCK|Stock insuficiente para ${detalle.explosivo}.`
          );
        }

        const nuevoStock =
          stockActual - cantidad;

        const movimientoUuid =
          randomUUID();

        const movimiento = (await db.insertar(`
            INSERT INTO movimientos_inventario (
              registro_uuid,
              fecha,
              tipo_movimiento,
              explosivo,
              cantidad,
              unidad,
              lote,
              vale_id,
              observacion,
              proveedor,
              documento_referencia,
              responsable,
              fuente_origen,
              sincronizado
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `, movimientoUuid,
            vale.fecha_vale,
            "DESPACHO",
            detalle.explosivo,
            cantidad,
            detalle.unidad || stock.unidad || null,
            detalle.lote,
            vale.id,
            `Despacho automático asociado al vale ${vale.numero_vale}`,
            null,
            vale.numero_vale,
            body.responsable ||
              sesion.nombre,
            "MINEBLAST_APP",
            0));

        const movimientoId = Number(
          movimiento
        );

        /*
         * Descontar stock.
         */
        (await db.ejecutar(`
          UPDATE inventario
          SET
            stock_actual = ?,
            actualizado_en = CURRENT_TIMESTAMP
          WHERE id = ?
        `, nuevoStock,
          stock.id));

        /*
         * Cola de sincronización.
         */
        (await db.ejecutar(`
          INSERT INTO sincronizacion (
            entidad,
            registro_id,
            registro_uuid,
            operacion,
            estado
          )
          VALUES (?, ?, ?, ?, ?)
        `, "MOVIMIENTO_INVENTARIO",
          movimientoId,
          movimientoUuid,
          "INSERT",
          "PENDIENTE"));

        movimientosCreados.push({
          registro_uuid: movimientoUuid,
          explosivo: detalle.explosivo,
          cantidad,
          lote: detalle.lote!,
          stock_restante: nuevoStock,
        });
      }

      /*
       * Cambiar estado del vale.
       */
      (await db.ejecutar(`
        UPDATE vales
        SET
          estado = 'DESPACHADO',
          sincronizado = 0,
          fecha_sincronizacion = NULL,
          actualizado_en = CURRENT_TIMESTAMP
        WHERE id = ?
      `, vale.id));

      /*
       * Como el vale cambió de estado,
       * debe volver a sincronizarse.
       */
      const colaVale = (await db.ejecutar(`
          UPDATE sincronizacion
          SET
            estado = 'PENDIENTE',
            intentos = 0,
            ultimo_error = NULL,
            sincronizado_en = NULL
          WHERE entidad = 'VALE'
            AND registro_uuid = ?
        `, vale.registro_uuid));

      if (colaVale.cambios === 0) {
        (await db.ejecutar(`
          INSERT INTO sincronizacion (
            entidad,
            registro_id,
            registro_uuid,
            operacion,
            estado
          )
          VALUES (?, ?, ?, ?, ?)
        `, "VALE",
          vale.id,
          vale.registro_uuid,
          "INSERT",
          "PENDIENTE"));
      }

      /*
       * Auditoría general del despacho.
       */
      (await db.ejecutar(`
        INSERT INTO auditoria (
          registro_uuid,
          usuario,
          accion,
          entidad,
          registro_id,
          detalle
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `, randomUUID(),
        sesion.usuario,
        "DESPACHO_VALE",
        "VALE",
        vale.id,
        `Despacho automático del vale ${vale.numero_vale}. Productos despachados: ${detalles.length}.`));

      return movimientosCreados;
    });

    const movimientos =
      await ejecutarDespacho();

    return NextResponse.json(
      {
        mensaje:
          "Despacho realizado correctamente.",

        vale: {
          id: vale.id,
          numero_vale: vale.numero_vale,
          estado: "DESPACHADO",
          labor: vale.labor,
        },

        productos_despachados:
          movimientos.length,

        movimientos,

        sincronizacion:
          "PENDIENTE",
      },
      {
        status: 201,
      }
    );
  } catch (error: any) {
    console.error(
      "Error realizando despacho:",
      error
    );

    const mensaje = String(
      error?.message ?? ""
    );

    if (mensaje.startsWith("STOCK|")) {
      return NextResponse.json(
        {
          error:
            mensaje.split("|")[1] ??
            "Stock insuficiente.",
        },
        {
          status: 409,
        }
      );
    }

    return NextResponse.json(
      {
        error:
          "No fue posible realizar el despacho.",
        detalle: detalleError(error),
      },
      {
        status: 500,
      }
    );
  }
}