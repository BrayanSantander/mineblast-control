import { NextRequest, NextResponse } from "next/server";
import { requerirPermiso } from "@/lib/autorizacion";
import { queryDatabricks } from "@/lib/databricks";

export async function GET(request: NextRequest) {
  const { respuesta: denegado } = await requerirPermiso(request, "VER_DASHBOARD");
  if (denegado) return denegado;

  try {
    const anio = Number(
      request.nextUrl.searchParams.get("anio") ?? "2026"
    );

    if (
      !Number.isInteger(anio) ||
      anio < 2022 ||
      anio > 2026
    ) {
      return NextResponse.json(
        {
          error: "Año no válido",
        },
        {
          status: 400,
        }
      );
    }

    const rows = await queryDatabricks(`
      SELECT
        explosivo,
        SUM(cantidad_total) AS cantidad_total
      FROM mineblast.analytics.vw_consumo_explosivo_mensual
      WHERE anio = ${anio}
      GROUP BY explosivo
      ORDER BY cantidad_total DESC
    `);

    return NextResponse.json({
      datos: rows,
    });
  } catch (error) {
    console.error(
      "Error obteniendo consumo por explosivo:",
      error
    );

    return NextResponse.json(
      {
        error: "No fue posible obtener consumo por explosivo",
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