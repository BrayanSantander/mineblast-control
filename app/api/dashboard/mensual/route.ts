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
        anio,
        numero_mes,
        mes,
        avance_metros,
        toneladas,
        consumo_total,

        consumo_equivalente_total
          AS consumo_equivalente,

        costo_total_explosivos
          AS costo_explosivos

      FROM mineblast.analytics.vw_dashboard_kpi_mensual

      WHERE anio = ${anio}

      ORDER BY numero_mes
    `);

    return NextResponse.json({
      datos: rows,
    });
  } catch (error) {
    console.error(
      "Error obteniendo datos mensuales:",
      error
    );

    return NextResponse.json(
      {
        error: "No fue posible obtener datos mensuales",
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
