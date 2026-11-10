import { NextRequest, NextResponse } from "next/server";

import { requerirPermiso } from "@/lib/autorizacion";
import { estadoDatabricks } from "@/lib/databricks";

/*
 * Estado de la conexión con el Data Warehouse. Las pantallas analíticas
 * lo consultan antes de pedir datos, para mostrar un único aviso claro
 * cuando Databricks no está disponible.
 */
export async function GET(request: NextRequest) {
  const { respuesta } = await requerirPermiso(request, "VER_DASHBOARD", "VER_REPORTES");
  if (respuesta) return respuesta;

  const forzar = request.nextUrl.searchParams.get("reintentar") === "1";
  const estado = await estadoDatabricks(forzar);
  return NextResponse.json(estado, { status: estado.disponible ? 200 : 503 });
}
