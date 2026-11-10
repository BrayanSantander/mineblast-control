import { NextRequest, NextResponse } from "next/server";

import { buscarPorId, cambiarPassword, registrarAuditoria, revocarSesionesDeUsuario } from "@/lib/cuentas";
import { requerirSesion } from "@/lib/autorizacion";
import { validarPoliticaPassword, verificarPassword } from "@/lib/seguridad";
import { inicioPorRol } from "@/lib/usuarios";
import { problemaEnEntrada } from "@/lib/validacion";

export async function POST(request: NextRequest) {
  const { usuario, respuesta } = await requerirSesion(request);
  if (respuesta) return respuesta;

  const body = await request.json().catch(() => ({}));

  const problemaEntrada = problemaEnEntrada(body);

  if (problemaEntrada) {

    return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });

  }
  const actual = String(body.actual ?? "");
  const nueva = String(body.nueva ?? "");
  const confirmacion = String(body.confirmacion ?? "");

  const fila = await buscarPorId(usuario.id);
  if (!fila || !verificarPassword(actual, fila.password_hash)) {
    await registrarAuditoria(usuario.usuario, "CAMBIO_PASSWORD_FALLIDO", "USUARIO", null, "Contraseña actual incorrecta");
    return NextResponse.json({ error: "La contraseña actual no es correcta." }, { status: 400 });
  }
  if (nueva !== confirmacion) {
    return NextResponse.json({ error: "La confirmación no coincide con la nueva contraseña." }, { status: 400 });
  }
  if (nueva === actual) {
    return NextResponse.json({ error: "La nueva contraseña debe ser distinta de la actual." }, { status: 400 });
  }
  const politica = validarPoliticaPassword(nueva, usuario.usuario);
  if (politica) {
    return NextResponse.json({ error: politica }, { status: 400 });
  }

  await cambiarPassword(usuario.id, nueva);
  await revocarSesionesDeUsuario(usuario.id, usuario.sid);
  await registrarAuditoria(usuario.usuario, "CAMBIO_PASSWORD", "USUARIO", null, "Contraseña actualizada por el titular");

  return NextResponse.json({ mensaje: "Contraseña actualizada correctamente.", destino: usuario.debeActivarMfa ? "/cuenta/seguridad" : inicioPorRol(usuario.rol) });
}
