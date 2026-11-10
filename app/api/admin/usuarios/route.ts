import { NextRequest, NextResponse } from "next/server";

import {
  actualizarUsuario,
  asignarPasswordTemporal,
  buscarPorId,
  buscarPorUsuario,
  cerrarSolicitudes,
  contarAdministradoresActivos,
  crearUsuario,
  desbloquearUsuario,
  HORAS_CLAVE_TEMPORAL,
  listarSolicitudesPendientes,
  listarUsuarios,
  registrarAuditoria,
  restablecerMfa,
} from "@/lib/cuentas";
import { correoConfigurado, enviarCorreo, esCorreoValido, mensajeClaveTemporal, type ResultadoEnvio } from "@/lib/correo";
import { requerirPermiso } from "@/lib/autorizacion";
import { esRolValido, NOMBRE_ROL } from "@/lib/usuarios";
import { problemaEnEntrada } from "@/lib/validacion";

export async function GET(request: NextRequest) {
  const { respuesta } = await requerirPermiso(request, "ADMINISTRAR_USUARIOS");
  if (respuesta) return respuesta;

  return NextResponse.json({
    datos: await listarUsuarios(),
    solicitudes: await listarSolicitudesPendientes(),
    correo: {
      configurado: correoConfigurado(),
      remitente: process.env.SMTP_FROM || process.env.SMTP_USER || null,
    },
    horasVigencia: HORAS_CLAVE_TEMPORAL,
  });
}

/*
 * Entrega de la clave temporal: se envía por correo si está configurado y
 * la cuenta tiene correo; en cualquier caso se devuelve una sola vez al
 * administrador para que pueda entregarla por otro medio seguro.
 */
async function entregarCredencial(
  datos: { nombre: string; usuario: string; correo: string | null; password: string; expira: string; nueva: boolean },
  quiereCorreo: boolean,
  admin: string
) {
  const mensaje = mensajeClaveTemporal(datos);

  let envio: ResultadoEnvio | null = null;
  if (quiereCorreo && datos.correo) {
    envio = await enviarCorreo({ para: datos.correo, asunto: mensaje.asunto, texto: mensaje.texto, html: mensaje.html });
    await registrarAuditoria(
      admin,
      envio.enviado ? "CLAVE_ENVIADA_CORREO" : "CLAVE_CORREO_FALLIDO",
      "USUARIO",
      null,
      envio.enviado ? `${datos.usuario} → ${datos.correo}` : `${datos.usuario}: ${envio.motivo}`.slice(0, 300)
    );
  }

  return {
    credencial: {
      usuario: datos.usuario,
      nombre: datos.nombre,
      correo: datos.correo,
      password: datos.password,
      expira: datos.expira,
      asunto: mensaje.asunto,
      texto: mensaje.texto,
    },
    envio,
  };
}

function validarCorreo(correo: string) {
  return correo && !esCorreoValido(correo) ? "El correo electrónico no es válido." : null;
}

/* Crear cuenta con clave temporal generada por el sistema. */
export async function POST(request: NextRequest) {
  const { usuario: admin, respuesta } = await requerirPermiso(request, "ADMINISTRAR_USUARIOS");
  if (respuesta) return respuesta;

  const body = await request.json().catch(() => ({}));

  const problemaEntrada = problemaEnEntrada(body);

  if (problemaEntrada) {

    return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });

  }
  const usuario = String(body.usuario ?? "").trim().toLowerCase();
  const nombre = String(body.nombre ?? "").trim();
  const cargo = String(body.cargo ?? "").trim();
  const correo = String(body.correo ?? "").trim().toLowerCase();
  const rol = body.rol;

  if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) {
    return NextResponse.json(
      { error: "El usuario debe tener entre 3 y 30 caracteres: letras minúsculas, números, punto, guion o guion bajo." },
      { status: 400 }
    );
  }
  if (nombre.length < 3) {
    return NextResponse.json({ error: "Ingresa el nombre completo." }, { status: 400 });
  }
  const errorCorreo = validarCorreo(correo);
  if (errorCorreo) {
    return NextResponse.json({ error: errorCorreo }, { status: 400 });
  }
  if (!esRolValido(rol)) {
    return NextResponse.json({ error: "Selecciona un rol válido." }, { status: 400 });
  }
  if (await buscarPorUsuario(usuario)) {
    return NextResponse.json({ error: "Ese nombre de usuario ya existe." }, { status: 409 });
  }

  const { id, password, expira } = await crearUsuario({ usuario, nombre, cargo, correo, rol });
  await registrarAuditoria(admin.usuario, "CREAR_USUARIO", "USUARIO", null, `${id} ${usuario} (${NOMBRE_ROL[rol]})`);

  const entrega = await entregarCredencial(
    { nombre, usuario, correo: correo || null, password, expira, nueva: true },
    body.enviarCorreo !== false,
    admin.usuario
  );

  return NextResponse.json({ mensaje: "Cuenta creada con clave temporal.", id, ...entrega }, { status: 201 });
}

/*
 * Acciones sobre una cuenta: actualizar datos o rol, activar/desactivar,
 * desbloquear, enviar clave temporal o descartar una solicitud.
 */
export async function PATCH(request: NextRequest) {
  const { usuario: admin, respuesta } = await requerirPermiso(request, "ADMINISTRAR_USUARIOS");
  if (respuesta) return respuesta;

  const body = await request.json().catch(() => ({}));

  const problemaEntrada = problemaEnEntrada(body);

  if (problemaEntrada) {

    return NextResponse.json({ error: problemaEntrada, codigo: "ENTRADA_INVALIDA" }, { status: 400 });

  }
  const id = String(body.id ?? "");
  const accion = String(body.accion ?? "");
  const objetivo = await buscarPorId(id);

  if (!objetivo) {
    return NextResponse.json({ error: "La cuenta no existe." }, { status: 404 });
  }

  const quitaUltimoAdmin =
    objetivo.rol === "ADMINISTRADOR" &&
    objetivo.activo === 1 &&
    await contarAdministradoresActivos() <= 1;

  switch (accion) {
    case "actualizar": {
      if (body.rol !== undefined && !esRolValido(body.rol)) {
        return NextResponse.json({ error: "Rol no válido." }, { status: 400 });
      }
      if (quitaUltimoAdmin && body.rol && body.rol !== "ADMINISTRADOR") {
        return NextResponse.json({ error: "Debe existir al menos un administrador activo." }, { status: 409 });
      }
      const correo = body.correo === undefined ? undefined : String(body.correo).trim().toLowerCase();
      const errorCorreo = correo === undefined ? null : validarCorreo(correo);
      if (errorCorreo) {
        return NextResponse.json({ error: errorCorreo }, { status: 400 });
      }
      if (body.nombre !== undefined && String(body.nombre).trim().length < 3) {
        return NextResponse.json({ error: "Ingresa el nombre completo." }, { status: 400 });
      }
      await actualizarUsuario(id, {
        nombre: body.nombre === undefined ? undefined : String(body.nombre),
        cargo: body.cargo === undefined ? undefined : String(body.cargo),
        correo,
        rol: body.rol,
      });
      const cambios = [
        body.rol && body.rol !== objetivo.rol ? `rol ${objetivo.rol} → ${body.rol}` : null,
        correo !== undefined && correo !== (objetivo.correo ?? "") ? "correo" : null,
        body.nombre !== undefined && String(body.nombre).trim() !== objetivo.nombre ? "nombre" : null,
        body.cargo !== undefined && String(body.cargo).trim() !== (objetivo.cargo ?? "") ? "cargo" : null,
      ].filter(Boolean);
      await registrarAuditoria(admin.usuario, "ACTUALIZAR_USUARIO", "USUARIO", null, `${id} ${objetivo.usuario}: ${cambios.join(", ") || "sin cambios"}`);
      return NextResponse.json({ mensaje: "Cuenta actualizada." });
    }

    case "activar":
    case "desactivar": {
      const activo = accion === "activar";
      if (!activo && objetivo.id === admin.id) {
        return NextResponse.json({ error: "No puedes desactivar tu propia cuenta." }, { status: 409 });
      }
      if (!activo && quitaUltimoAdmin) {
        return NextResponse.json({ error: "Debe existir al menos un administrador activo." }, { status: 409 });
      }
      await actualizarUsuario(id, { activo });
      if (!activo) await cerrarSolicitudes(id, "DESCARTADA", admin.usuario);
      await registrarAuditoria(admin.usuario, activo ? "ACTIVAR_USUARIO" : "DESACTIVAR_USUARIO", "USUARIO", null, `${id} ${objetivo.usuario}`);
      return NextResponse.json({ mensaje: activo ? "Cuenta activada." : "Cuenta desactivada y sesiones cerradas." });
    }

    case "desbloquear": {
      await desbloquearUsuario(id);
      await registrarAuditoria(admin.usuario, "DESBLOQUEAR_USUARIO", "USUARIO", null, `${id} ${objetivo.usuario}`);
      return NextResponse.json({ mensaje: "Cuenta desbloqueada." });
    }

    case "clave_temporal": {
      if (objetivo.activo !== 1) {
        return NextResponse.json({ error: "Activa la cuenta antes de enviarle una clave temporal." }, { status: 409 });
      }
      if (objetivo.id === admin.id) {
        return NextResponse.json({ error: "Para tu propia cuenta usa «Contraseña» en el menú lateral." }, { status: 409 });
      }
      const { password, expira } = await asignarPasswordTemporal(id);
      await cerrarSolicitudes(id, "ATENDIDA", admin.usuario);
      await registrarAuditoria(admin.usuario, "CLAVE_TEMPORAL", "USUARIO", null, `${id} ${objetivo.usuario}: vence ${expira}`);

      const entrega = await entregarCredencial(
        { nombre: objetivo.nombre, usuario: objetivo.usuario, correo: objetivo.correo, password, expira, nueva: false },
        body.enviarCorreo !== false,
        admin.usuario
      );
      return NextResponse.json({ mensaje: "Clave temporal generada. Se cerraron las sesiones abiertas de la cuenta.", ...entrega });
    }

    case "restablecer_mfa": {
      await restablecerMfa(id);
      await registrarAuditoria(admin.usuario, "MFA_RESTABLECIDO", "USUARIO", null, `${id} ${objetivo.usuario}: se quitó el segundo factor y se cerraron sus sesiones`);
      return NextResponse.json({ mensaje: "Verificación en dos pasos restablecida. La persona deberá activarla de nuevo al ingresar." });
    }

    case "descartar_solicitud": {
      const n = await cerrarSolicitudes(id, "DESCARTADA", admin.usuario);
      await registrarAuditoria(admin.usuario, "SOLICITUD_DESCARTADA", "USUARIO", null, `${id} ${objetivo.usuario}`);
      return NextResponse.json({ mensaje: n ? "Solicitud descartada." : "No había solicitudes pendientes." });
    }

    default:
      return NextResponse.json({ error: "Acción no reconocida." }, { status: 400 });
  }
}
