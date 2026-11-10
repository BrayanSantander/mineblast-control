import { NextRequest, NextResponse } from "next/server";
import { requerirPermiso } from "@/lib/autorizacion";
import { randomUUID } from "crypto";
import db, { esViolacionUnica } from "@/lib/database";
import { problemaEnEntrada } from "@/lib/validacion";

const UUID_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const { respuesta: denegado } = await requerirPermiso(request, "VER_VALES");
  if (denegado) return denegado;

  try {
    const vales = (await db.todos(`
        SELECT
          id,
          registro_uuid,
          numero_vale,
          fecha_vale,
          fecha_disparo,
          turno,
          sector,
          labor,
          nivel,
          tipo,
          tipo_diagrama,
          supervisor,
          estado,
          fuente_origen,
          sincronizado,
          fecha_sincronizacion,
          creado_en
        FROM vales
        ORDER BY id DESC
      `));

    return NextResponse.json({
      datos: vales,
    });
  } catch (error) {
    console.error("Error GET /api/vales:", error);

    return NextResponse.json(
      {
        error: "No fue posible obtener los vales.",
      },
      {
        status: 500,
      }
    );
  }
}

export async function POST(request: NextRequest) {
  const { usuario: sesion, respuesta: denegado } = await requerirPermiso(request, "CREAR_VALE");
  if (denegado) return denegado;

  let uuidReintento: string | null = null;

  try {
    const body = await request.json();
    const problemaEntrada = problemaEnEntrada(body);
    if (problemaEntrada) {
      return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });
    }

    if (
      !body.numero_vale ||
      !body.fecha_vale ||
      !body.turno ||
      !body.labor
    ) {
      return NextResponse.json(
        {
          error:
            "Número de vale, fecha, turno y labor son obligatorios.",
        },
        {
          status: 400,
        }
      );
    }

    const lineasValidas = Array.isArray(body.detalle)
      ? body.detalle.filter(
          (p: { explosivo?: string; cantidad?: unknown }) =>
            p && p.explosivo && Number(p.cantidad) > 0
        )
      : [];

    if (lineasValidas.length === 0) {
      return NextResponse.json(
        {
          error:
            "El vale debe tener al menos un producto con explosivo y cantidad mayor que cero.",
        },
        {
          status: 400,
        }
      );
    }

    /*
     * Idempotencia para el modo sin conexión: la tablet genera el
     * registro_uuid al capturar el vale y lo reenvía hasta recibir
     * respuesta. Si ese UUID ya existe, el vale ya llegó en un intento
     * anterior (por ejemplo, se cortó la señal antes de la respuesta) y se
     * responde 200 con el mismo id, sin crear un duplicado.
     */
    const uuidCliente =
      typeof body.registro_uuid === "string" && UUID_VALIDO.test(body.registro_uuid) ? body.registro_uuid.toLowerCase() : null;

    uuidReintento = uuidCliente;

    if (uuidCliente) {
      const existente = await db.uno<{ id: number; numero_vale: string }>(
        `SELECT id, numero_vale FROM vales WHERE registro_uuid = ?`,
        uuidCliente
      );
      if (existente) {
        return NextResponse.json({
          mensaje: `El vale ${existente.numero_vale} ya estaba registrado.`,
          vale_id: existente.id,
          registro_uuid: uuidCliente,
          duplicado: true,
        });
      }
    }

    const capturadoSinConexion =
      typeof body.capturado_en === "string" && !Number.isNaN(Date.parse(body.capturado_en)) ? body.capturado_en : null;

    const transaction = () => db.transaccion(async () => {
      const valeUuid = uuidCliente ?? randomUUID();

      const resultado = (await db.insertar(`
          INSERT INTO vales (
            registro_uuid,
            numero_vale,
            fecha_vale,
            fecha_disparo,
            turno,
            sector,
            labor,
            nivel,
            tipo,
            tipo_diagrama,
            supervisor,
            estado,
            fuente_origen,
            sincronizado
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, valeUuid,
          body.numero_vale,
          body.fecha_vale,
          body.fecha_disparo || null,
          body.turno,
          body.sector || null,
          body.labor,
          body.nivel || null,
          body.tipo || null,
          body.tipo_diagrama || null,
          body.supervisor || null,
          "PENDIENTE",
          "MINEBLAST_APP",
          0));

      const valeId = Number(resultado);

      if (Array.isArray(body.detalle)) {
        const sqlDetalle = `
          INSERT INTO vale_detalle (
            registro_uuid,
            vale_id,
            explosivo,
            cantidad,
            unidad,
            lote,
            sincronizado
          )
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `;

        for (const producto of body.detalle) {
          const cantidad = Number(producto.cantidad);

          if (!producto.explosivo || cantidad <= 0) {
            continue;
          }

          await db.ejecutar(sqlDetalle,
            randomUUID(),
            valeId,
            producto.explosivo,
            cantidad,
            producto.unidad || null,
            producto.lote || null,
            0
          );
        }
      }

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
        valeId,
        valeUuid,
        "INSERT",
        "PENDIENTE"));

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
        "CREAR",
        "VALE",
        valeId,
        capturadoSinConexion
          ? `Creación del vale ${body.numero_vale} (capturado sin conexión el ${capturadoSinConexion}, recibido al reconectar)`
          : `Creación del vale ${body.numero_vale}`));

      return {
        valeId,
        valeUuid,
      };
    });

    const resultado = await transaction();

    return NextResponse.json(
      {
        mensaje: "Vale registrado correctamente.",
        vale_id: resultado.valeId,
        registro_uuid: resultado.valeUuid,
        sincronizacion: "PENDIENTE",
      },
      {
        status: 201,
      }
    );
  } catch (error: any) {
    console.error("Error POST /api/vales:", error);

    // Dos reenvíos simultáneos del mismo vale: el segundo choca con el UUID ya guardado.
    if (esViolacionUnica(error) && uuidReintento) {
      const existente = await db.uno<{ id: number }>(`SELECT id FROM vales WHERE registro_uuid = ?`, uuidReintento);
      if (existente) {
        return NextResponse.json({ mensaje: "El vale ya estaba registrado.", vale_id: existente.id, registro_uuid: uuidReintento, duplicado: true });
      }
    }

    if (
      esViolacionUnica(error)
    ) {
      return NextResponse.json(
        {
          error:
            "El número de vale o registro ya se encuentra registrado.",
        },
        {
          status: 409,
        }
      );
    }

    return NextResponse.json(
      {
        error: "No fue posible registrar el vale.",
      },
      {
        status: 500,
      }
    );
  }
}