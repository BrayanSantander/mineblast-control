import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { sesionVigente } from "@/lib/cuentas";
import { COOKIE_SESION, leerSesionFirmada, mfaObligatorio } from "@/lib/seguridad";
import { inicioPorRol } from "@/lib/usuarios";

/*
 * Punto de entrada después de iniciar sesión: envía a cada perfil a su
 * pantalla principal (o al cambio de contraseña si es obligatorio).
 */
export default async function InicioPage() {
  const token = (await cookies()).get(COOKIE_SESION)?.value;
  const carga = leerSesionFirmada(token);
  const usuario = carga ? await sesionVigente(carga.sid, carga.uid) : null;

  if (!usuario) {
    redirect("/login");
  }

  if (usuario.debe_cambiar_password === 1) {
    redirect("/cuenta/contrasena");
  }

  if (mfaObligatorio(usuario.rol) && usuario.mfa_activo !== 1) {
    redirect("/cuenta/seguridad");
  }

  redirect(inicioPorRol(usuario.rol));
}
