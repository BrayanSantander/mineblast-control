import { NextRequest, NextResponse } from "next/server";

import { requerirSesion } from "@/lib/autorizacion";
import { confirmarMfa, iniciarMfa, registrarAuditoria } from "@/lib/cuentas";
import { mfaObligatorio } from "@/lib/seguridad";
import { inicioPorRol } from "@/lib/usuarios";
import { problemaEnEntrada } from "@/lib/validacion";

/*
 * Verificación en dos pasos (TOTP) del titular de la sesión.
 *   GET                       estado: activo / obligatorio para su perfil
 *   POST {accion:"iniciar"}   genera la clave para la aplicación autenticadora
 *   POST {accion:"confirmar", codigo}  la activa si el código es válido
 * Usa requerirSesion (no requerirPermiso) porque debe funcionar justamente
 * cuando el perfil todavía no tiene el segundo factor activo.
 */

export async function GET(request: NextRequest) {
  const { usuario, respuesta } = await requerirSesion(request);
  if (respuesta) return respuesta;
  return NextResponse.json({ activo: usuario.mfaActivo, obligatorio: mfaObligatorio(usuario.rol) });
}

export async function POST(request: NextRequest) {
  const { usuario, respuesta } = await requerirSesion(request);
  if (respuesta) return respuesta;
  if (usuario.debeCambiarPassword) {
    return NextResponse.json({ error: "Primero cambia tu clave temporal.", codigo: "CAMBIO_PASSWORD" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));

  const problemaEntrada = problemaEnEntrada(body);

  if (problemaEntrada) {

    return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });

  }

  if (body.accion === "iniciar") {
    const datos = await iniciarMfa(usuario.id);
    if (!datos) {
      return NextResponse.json({ error: "La verificación en dos pasos ya está activa." }, { status: 409 });
    }
    await registrarAuditoria(usuario.usuario, "MFA_INICIADO", "USUARIO", null, "Genera clave para aplicación autenticadora");
    return NextResponse.json(datos, { headers: { "Cache-Control": "no-store" } });
  }

  if (body.accion === "confirmar") {
    const ok = await confirmarMfa(usuario.id, String(body.codigo ?? ""));
    if (!ok) {
      await registrarAuditoria(usuario.usuario, "MFA_FALLIDO", "USUARIO", null, "Código incorrecto al activar");
      return NextResponse.json({ error: "El código no es válido. Revisa la hora del teléfono e intenta con el código nuevo." }, { status: 400 });
    }
    return NextResponse.json({ mensaje: "Verificación en dos pasos activada.", destino: inicioPorRol(usuario.rol) });
  }

  return NextResponse.json({ error: "Acción no reconocida." }, { status: 400 });
}
