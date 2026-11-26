import { NextRequest, NextResponse } from "next/server";

import { requerirPermiso } from "@/lib/autorizacion";
import db from "@/lib/database";
import { detalleError } from "@/lib/errores";
import { ErrorNegocio, auditar, encolar } from "@/lib/operacion";
import { problemaEnEntrada } from "@/lib/validacion";

/*
 * Transiciones de estado del vale (las demás ocurren por sí solas: el
 * despacho pasa de PENDIENTE a DESPACHADO).
 *
 *   ANULAR  PENDIENTE  → ANULADO   Quien lo solicitó (Jefe de turno) o un
 *                                  Supervisor, con motivo. No toca inventario:
 *                                  un vale pendiente no ha descontado nada.
 *   CERRAR  DESPACHADO → CERRADO   El polvorín, cuando terminó el turno y no
 *                                  habrá más devoluciones. Desde ahí el vale
 *                                  no admite cambios.
 *
 * Un vale despachado no se anula: su material ya salió del polvorín y se
 * corrige con una devolución. El vale nunca se borra y el cambio queda en
 * la auditoría y en la cola de envío a la central.
 */
const TRANSICIONES = {
  ANULAR: { desde: "PENDIENTE", hacia: "ANULADO", permisos: ["ANULAR_VALE"] },
  CERRAR: { desde: "DESPACHADO", hacia: "CERRADO", permisos: ["DESPACHAR_VALE"] },
} as const;

type Accion = keyof typeof TRANSICIONES;

export async function POST(request: NextRequest) {
  const { usuario: sesion, respuesta: denegado } = await requerirPermiso(request, "ANULAR_VALE", "DESPACHAR_VALE");
  if (denegado) return denegado;

  try {
    const body = await request.json();
    const problemaEntrada = problemaEnEntrada(body);
    if (problemaEntrada) {
      return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });
    }

    const valeId = Number(body.vale_id);
    const accion = String(body.accion ?? "").toUpperCase() as Accion;
    const motivo = String(body.motivo ?? "").trim();
    if (!Number.isInteger(valeId) || valeId <= 0) {
      return NextResponse.json({ error: "Debes seleccionar un vale válido." }, { status: 400 });
    }
    const regla = TRANSICIONES[accion];
    if (!regla) {
      return NextResponse.json({ error: "La acción debe ser ANULAR o CERRAR." }, { status: 400 });
    }
    if (!regla.permisos.some((p) => sesion.permisos.includes(p))) {
      return NextResponse.json({ error: "Tu perfil no puede realizar esta acción sobre el vale.", codigo: "SIN_PERMISO" }, { status: 403 });
    }
    if (accion === "ANULAR" && motivo.length < 5) {
      return NextResponse.json({ error: "Indica el motivo de la anulación (al menos 5 caracteres)." }, { status: 400 });
    }

    const resultado = await db.transaccion(async () => {
      // Bloquea el vale: una anulación y un despacho simultáneos quedan en fila.
      await db.ejecutar(`UPDATE vale SET actualizado_en = actualizado_en WHERE id = ?`, valeId);
      const vale = await db.uno<{ id: number; registro_uuid: string; numero_vale: string; estado: string; solicitante_id: string | null }>(
        `SELECT id, registro_uuid, numero_vale, estado, solicitante_id FROM vale WHERE id = ?`,
        valeId
      );
      if (!vale) throw new ErrorNegocio(404, "El vale seleccionado no existe.");

      // El Jefe de turno solo anula sus propios vales; el Supervisor, cualquiera.
      if (accion === "ANULAR" && sesion.rol !== "SUPERVISOR" && vale.solicitante_id !== sesion.id) {
        throw new ErrorNegocio(403, "Solo puedes anular los vales que tú solicitaste.", "SIN_PERMISO");
      }
      if (vale.estado !== regla.desde) {
        const razon =
          accion === "ANULAR" && vale.estado === "DESPACHADO"
            ? "El vale ya fue despachado: el material salió del polvorín. Registra una devolución en lugar de anularlo."
            : `El vale está ${vale.estado.toLowerCase()} y solo puede ${accion === "ANULAR" ? "anularse" : "cerrarse"} si está ${regla.desde.toLowerCase()}.`;
        throw new ErrorNegocio(409, razon, "TRANSICION_INVALIDA");
      }

      await db.ejecutar(
        `UPDATE vale SET estado = ?, sincronizado = 0, fecha_sincronizacion = NULL, actualizado_en = CURRENT_TIMESTAMP WHERE id = ?`,
        regla.hacia,
        vale.id
      );
      await encolar("VALE", vale.id, vale.registro_uuid);
      await auditar(
        sesion.usuario,
        accion === "ANULAR" ? "ANULAR_VALE" : "CERRAR_VALE",
        "VALE",
        vale.id,
        `Vale ${vale.numero_vale}: ${regla.desde} → ${regla.hacia}${motivo ? `. Motivo: ${motivo.slice(0, 300)}` : ""}`
      );
      return { id: vale.id, numero_vale: vale.numero_vale, estado: regla.hacia };
    });

    return NextResponse.json({
      mensaje: accion === "ANULAR" ? `Vale ${resultado.numero_vale} anulado.` : `Vale ${resultado.numero_vale} cerrado.`,
      vale: resultado,
      sincronizacion: "PENDIENTE",
    });
  } catch (error: unknown) {
    if (error instanceof ErrorNegocio) {
      const codigo = error.detalle === "SIN_PERMISO" || error.detalle === "TRANSICION_INVALIDA" ? error.detalle : undefined;
      return NextResponse.json({ error: error.message, codigo }, { status: error.estado });
    }
    console.error("Error POST /api/vales/estado:", error);
    return NextResponse.json({ error: "No fue posible cambiar el estado del vale.", detalle: detalleError(error) }, { status: 500 });
  }
}
