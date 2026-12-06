import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";

import { requerirPermiso } from "@/lib/autorizacion";
import db, { esViolacionUnica } from "@/lib/database";
import { detalleError } from "@/lib/errores";
import {
  ErrorNegocio,
  SQL_LINEAS,
  SQL_VALES,
  auditar,
  encolar,
  explosivoPorNombre,
  lotePorCodigo,
  obtenerOCrearLabor,
  turnoPorCodigo,
  validarUnidad,
} from "@/lib/operacion";
import { problemaEnEntrada } from "@/lib/validacion";

const UUID_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const { respuesta: denegado } = await requerirPermiso(request, "VER_VALES");
  if (denegado) return denegado;

  try {
    const vales = await db.todos(`${SQL_VALES} ORDER BY v.id DESC`);
    // ?detalle=1 agrega las líneas de cada vale (vale_detalle con su nro_linea).
    if (request.nextUrl.searchParams.get("detalle") === "1") {
      const lineas = await db.todos(`${SQL_LINEAS} ORDER BY d.vale_id, d.nro_linea`);
      for (const v of vales) v.detalle = lineas.filter((l) => l.vale_id === v.id);
    }
    return NextResponse.json({ datos: vales });
  } catch (error) {
    console.error("Error GET /api/vales:", error);
    return NextResponse.json({ error: "No fue posible obtener los vales." }, { status: 500 });
  }
}

type LineaEntrada = { explosivo?: unknown; cantidad?: unknown; unidad?: unknown; lote?: unknown };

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

    if (!body.numero_vale || !body.fecha_vale || !body.turno || !body.labor) {
      return NextResponse.json({ error: "Número de vale, fecha, turno y labor son obligatorios." }, { status: 400 });
    }

    const lineas: LineaEntrada[] = Array.isArray(body.detalle)
      ? body.detalle.filter((p: LineaEntrada) => p && p.explosivo && Number(p.cantidad) > 0)
      : [];
    if (lineas.length === 0) {
      return NextResponse.json(
        { error: "El vale debe tener al menos un producto con explosivo y cantidad mayor que cero." },
        { status: 400 }
      );
    }

    /*
     * Idempotencia para el modo sin conexión: la tablet genera el
     * registro_uuid al capturar el vale y lo reenvía hasta recibir
     * respuesta. Si ese UUID ya existe, el vale ya llegó en un intento
     * anterior y se responde 200 con el mismo id, sin crear un duplicado.
     */
    const uuidCliente =
      typeof body.registro_uuid === "string" && UUID_VALIDO.test(body.registro_uuid) ? body.registro_uuid.toLowerCase() : null;
    uuidReintento = uuidCliente;

    if (uuidCliente) {
      const existente = await db.uno<{ id: number; numero_vale: string }>(`SELECT id, numero_vale FROM vale WHERE registro_uuid = ?`, uuidCliente);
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

    const supervisor = String(body.supervisor ?? "").trim() || null;

    const resultado = await db.transaccion(async () => {
      const valeUuid = uuidCliente ?? randomUUID();
      if (supervisor) {
        // Se acepta también una cuenta desactivada después de capturar el vale sin conexión.
        const registrado = await db.uno<{ id: string }>(
          `SELECT id FROM usuario WHERE rol = 'SUPERVISOR' AND nombre = ?`,
          supervisor
        );
        if (!registrado) throw new ErrorNegocio(400, `El supervisor ${supervisor} no está registrado en el sistema.`);
      }
      const turnoId = await turnoPorCodigo(body.turno);
      const laborId = await obtenerOCrearLabor(body.sector, body.labor, body.nivel);

      // Se valida todo el detalle contra los catálogos antes de escribir.
      const detalle: { explosivoId: number; loteId: number | null; cantidad: number }[] = [];
      for (const linea of lineas) {
        const e = await explosivoPorNombre(linea.explosivo);
        validarUnidad(e, linea.unidad);
        let loteId: number | null = null;
        if (String(linea.lote ?? "").trim()) {
          const lote = await lotePorCodigo(e.id, linea.lote);
          if (!lote) throw new ErrorNegocio(400, `El lote ${String(linea.lote).trim()} no existe para ${e.nombre}.`);
          loteId = lote.id;
        }
        detalle.push({ explosivoId: e.id, loteId, cantidad: Number(linea.cantidad) });
      }

      const valeId = await db.insertar(
        `INSERT INTO vale (registro_uuid, numero_vale, fecha_vale, fecha_disparo, turno_id, labor_id, solicitante_id, tipo,
                           tipo_diagrama, supervisor, estado, fuente_origen, sincronizado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDIENTE', 'MINEBLAST_APP', 0)`,
        valeUuid,
        String(body.numero_vale).trim(),
        body.fecha_vale,
        body.fecha_disparo || null,
        turnoId,
        laborId,
        sesion.id,
        body.tipo || null,
        body.tipo_diagrama || null,
        supervisor
      );

      // Relación identificadora: cada línea toma la PK del vale y su número correlativo.
      let nroLinea = 0;
      for (const d of detalle) {
        nroLinea += 1;
        await db.ejecutar(
          `INSERT INTO vale_detalle (vale_id, nro_linea, registro_uuid, explosivo_id, lote_id, cantidad_solicitada, sincronizado)
           VALUES (?, ?, ?, ?, ?, ?, 0)`,
          valeId,
          nroLinea,
          randomUUID(),
          d.explosivoId,
          d.loteId,
          d.cantidad
        );
      }

      await encolar("VALE", valeId, valeUuid);
      await auditar(
        sesion.usuario,
        "CREAR",
        "VALE",
        valeId,
        capturadoSinConexion
          ? `Creación del vale ${body.numero_vale} con ${detalle.length} línea(s) (capturado sin conexión el ${capturadoSinConexion}, recibido al reconectar)`
          : `Creación del vale ${body.numero_vale} con ${detalle.length} línea(s)`
      );
      return { valeId, valeUuid, lineas: detalle.length };
    });

    return NextResponse.json(
      {
        mensaje: "Vale registrado correctamente.",
        vale_id: resultado.valeId,
        registro_uuid: resultado.valeUuid,
        lineas: resultado.lineas,
        sincronizacion: "PENDIENTE",
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ErrorNegocio) {
      return NextResponse.json({ error: error.message, detalle: error.detalle }, { status: error.estado });
    }
    // Dos reenvíos simultáneos del mismo vale: el segundo choca con el UUID ya guardado.
    if (esViolacionUnica(error) && uuidReintento) {
      const existente = await db.uno<{ id: number }>(`SELECT id FROM vale WHERE registro_uuid = ?`, uuidReintento);
      if (existente) {
        return NextResponse.json({ mensaje: "El vale ya estaba registrado.", vale_id: existente.id, registro_uuid: uuidReintento, duplicado: true });
      }
    }
    if (esViolacionUnica(error)) {
      return NextResponse.json({ error: "El número de vale o registro ya se encuentra registrado." }, { status: 409 });
    }
    console.error("Error POST /api/vales:", error);
    return NextResponse.json({ error: "No fue posible registrar el vale.", detalle: detalleError(error) }, { status: 500 });
  }
}
