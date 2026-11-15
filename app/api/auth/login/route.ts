import { NextRequest, NextResponse } from "next/server";

import { aSesion, autenticar, crearSesion, registrarAuditoria } from "@/lib/cuentas";
import { COOKIE_SESION, DURACION_SESION_SEG, firmarSesion, opcionesCookie } from "@/lib/seguridad";
import { inicioPorRol } from "@/lib/usuarios";
import { problemaEnEntrada } from "@/lib/validacion";
import { ipCliente } from "@/lib/ip-cliente";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const problemaEntrada = problemaEnEntrada(body);
    if (problemaEntrada) {
      return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });
    }
    const usuario = String(body.usuario ?? "").trim();
    const password = String(body.password ?? "");
    const codigo = body.codigo === undefined ? undefined : String(body.codigo);

    if (!usuario || !password) {
      return NextResponse.json({ error: "Ingresa tu usuario y contraseña." }, { status: 400 });
    }

    const resultado = await autenticar(usuario, password, codigo);

    if (!resultado.ok) {
      if (resultado.motivo === "BLOQUEADO") {
        return NextResponse.json(
          {
            error: `La cuenta está bloqueada temporalmente por intentos fallidos. Intenta nuevamente en ${resultado.minutos} minuto(s) o contacta al administrador.`,
            codigo: "BLOQUEADO",
          },
          { status: 423 }
        );
      }
      if (resultado.motivo === "INACTIVO") {
        return NextResponse.json(
          { error: "La cuenta está desactivada. Contacta al administrador del sistema.", codigo: "INACTIVO" },
          { status: 403 }
        );
      }
      if (resultado.motivo === "TEMPORAL_VENCIDA") {
        return NextResponse.json(
          {
            error: "Tu clave temporal venció. Usa «¿Olvidaste tu contraseña?» para pedir una nueva al administrador.",
            codigo: "TEMPORAL_VENCIDA",
          },
          { status: 401 }
        );
      }
      if (resultado.motivo === "MFA_REQUERIDO") {
        return NextResponse.json(
          { error: "Ingresa el código de 6 dígitos de tu aplicación autenticadora.", codigo: "MFA_REQUERIDO" },
          { status: 401 }
        );
      }
      if (resultado.motivo === "MFA_INVALIDO") {
        return NextResponse.json(
          { error: "El código de verificación no es válido o ya fue usado.", codigo: "MFA_INVALIDO" },
          { status: 401 }
        );
      }
      // Mensaje genérico: no revela si el usuario existe.
      return NextResponse.json({ error: "Usuario o contraseña incorrectos.", codigo: "CREDENCIALES" }, { status: 401 });
    }

    const fila = resultado.usuario;
    const ip = ipCliente(request, "") || null;
    const { sid, exp } = await crearSesion(fila.id, request.headers.get("user-agent"), ip);
    const sesion = aSesion(fila, sid, exp);

    await registrarAuditoria(fila.usuario, "LOGIN", "SESION", null, `Inicio de sesión (${fila.rol}${fila.mfa_activo === 1 ? ", con segundo factor" : ""})`);

    const response = NextResponse.json({
      mensaje: "Inicio de sesión correcto.",
      usuario: sesion,
      destino: sesion.debeCambiarPassword
        ? "/cuenta/contrasena"
        : sesion.debeActivarMfa
          ? "/cuenta/seguridad"
          : inicioPorRol(sesion.rol),
    });

    response.cookies.set(COOKIE_SESION, firmarSesion({ sid, uid: fila.id, exp }), opcionesCookie(DURACION_SESION_SEG));

    return response;
  } catch (error) {
    console.error("Error en inicio de sesión:", error);
    return NextResponse.json({ error: "No fue posible iniciar sesión. Intenta nuevamente." }, { status: 500 });
  }
}
