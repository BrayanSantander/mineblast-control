import { NextRequest, NextResponse } from "next/server";

import { requerirPermiso } from "@/lib/autorizacion";
import db from "@/lib/database";

/*
 * Supervisores que pueden asignarse a un vale: cuentas activas con rol
 * SUPERVISOR. El formulario los ofrece en una lista para que el nombre se
 * elija y no se escriba a mano.
 */
export async function GET(request: NextRequest) {
  const { respuesta: denegado } = await requerirPermiso(request, "CREAR_VALE");
  if (denegado) return denegado;

  try {
    const datos = await db.todos<{ id: string; nombre: string; cargo: string | null }>(
      `SELECT id, nombre, cargo FROM usuario WHERE rol = 'SUPERVISOR' AND activo = 1 ORDER BY nombre`
    );
    return NextResponse.json({ datos });
  } catch (error) {
    console.error("Error GET /api/vales/supervisores:", error);
    return NextResponse.json({ error: "No fue posible obtener los supervisores." }, { status: 500 });
  }
}
