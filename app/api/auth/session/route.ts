import { NextRequest, NextResponse } from "next/server";

import { obtenerSesion } from "@/lib/autorizacion";

export async function GET(request: NextRequest) {
  const usuario = await obtenerSesion(request);

  if (!usuario) {
    return NextResponse.json({ autenticado: false, usuario: null });
  }

  return NextResponse.json({ autenticado: true, usuario });
}
