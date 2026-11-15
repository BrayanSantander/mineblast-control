import { NextRequest, NextResponse } from "next/server";
import { requerirPermiso } from "@/lib/autorizacion";
import { queryDatabricks } from "@/lib/databricks";

export async function GET(request: NextRequest) {
  const { respuesta: denegado } = await requerirPermiso(request, "VER_DASHBOARD", "VER_VALES");
  if (denegado) return denegado;

  try {
    const numeroVale =
      request.nextUrl.searchParams.get("numero_vale");

    let where = "";

    if (numeroVale) {
      where = `
        WHERE numero_vale = :numero_vale
      `;
    }

    const rows = await queryDatabricks(`
      SELECT *
      FROM mineblast.analytics.vw_trazabilidad_vales
      ${where}
      ORDER BY fecha_vale DESC
    `, numeroVale ? { numero_vale: numeroVale } : undefined);

    return NextResponse.json({
      datos: rows,
    });
  } catch (error) {
    console.error(
      "Error consultando trazabilidad:",
      error
    );

    return NextResponse.json(
      {
        error:
          "No fue posible consultar la trazabilidad.",

        detalle:
          error instanceof Error
            ? error.message
            : String(error),
      },
      {
        status: 500,
      }
    );
  }
}