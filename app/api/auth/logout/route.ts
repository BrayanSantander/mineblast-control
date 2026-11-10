import { NextRequest, NextResponse } from "next/server";

import { registrarAuditoria, revocarSesion } from "@/lib/cuentas";
import { obtenerSesion } from "@/lib/autorizacion";
import { COOKIE_SESION, opcionesCookie } from "@/lib/seguridad";

export async function POST(request: NextRequest) {
  const usuario = await obtenerSesion(request);

  if (usuario) {
    await revocarSesion(usuario.sid);
    await registrarAuditoria(usuario.usuario, "LOGOUT", "SESION", null, "Cierre de sesión");
  }

  const response = NextResponse.json({ mensaje: "Sesión finalizada correctamente." });
  response.cookies.set(COOKIE_SESION, "", opcionesCookie(0));
  return response;
}
