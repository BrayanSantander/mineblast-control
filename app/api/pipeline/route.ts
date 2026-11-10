import { NextRequest, NextResponse } from "next/server";
import { requerirPermiso } from "@/lib/autorizacion";
import { procesarDataWarehouse } from "@/lib/pipeline-dw";

export async function POST(request: NextRequest) {
  const { usuario: sesion, respuesta: denegado } = await requerirPermiso(request, "SINCRONIZAR");
  if (denegado) return denegado;

  try {
    const resultado = await procesarDataWarehouse();

    return NextResponse.json(resultado);
  } catch (error) {
    console.error("Error pipeline DW:", error);

    return NextResponse.json(
      {
        estado: "ERROR",
        error: "No fue posible procesar el Data Warehouse.",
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
