import { NextRequest, NextResponse } from "next/server";
import { requerirPermiso } from "@/lib/autorizacion";
import db from "@/lib/database";

export async function GET(request: NextRequest) {
  const { respuesta: denegado } = await requerirPermiso(request, "VER_INVENTARIO");
  if (denegado) return denegado;

  try {
    const inventario = (await db.todos(`
        SELECT
          id,
          explosivo,
          lote,
          unidad,
          stock_actual,
          actualizado_en
        FROM inventario
        ORDER BY explosivo, lote
      `));

    return NextResponse.json({
      datos: inventario,
    });
  } catch (error) {
    console.error("Error GET /api/inventario:", error);

    return NextResponse.json(
      {
        error: "No fue posible obtener el inventario.",
      },
      {
        status: 500,
      }
    );
  }
}