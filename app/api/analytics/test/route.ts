import { NextRequest, NextResponse } from "next/server";

import { requerirPermiso } from "@/lib/autorizacion";
import { estadoDatabricks } from "@/lib/databricks";

/* Diagnóstico de la conexión con Databricks (fuerza una verificación nueva). */
export async function GET(request: NextRequest) {
  const { respuesta } = await requerirPermiso(request, "ADMINISTRAR_USUARIOS", "VER_DASHBOARD");
  if (respuesta) return respuesta;

  const estado = await estadoDatabricks(true);
  return NextResponse.json(estado, { status: estado.disponible ? 200 : 503 });
}
