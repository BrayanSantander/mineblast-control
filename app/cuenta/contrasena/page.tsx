"use client";

import { useState } from "react";
import { CheckCircle2, CircleAlert, KeyRound, ShieldCheck } from "lucide-react";

import { useSesion } from "@/components/SesionContext";

/*
 * Política NIST SP 800-63B: lo que importa es el largo. No se exigen
 * mayúsculas ni símbolos; el servidor rechaza además claves comunes o
 * relacionadas con la empresa o el sistema.
 */
const REGLAS = [
  { texto: "Al menos 12 caracteres (puede ser una frase)", ok: (p: string) => [...p].length >= 12 },
];

export default function CambiarContrasenaPage() {
  const sesion = useSesion();
  const obligatorio = Boolean(sesion?.debeCambiarPassword);

  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [confirmacion, setConfirmacion] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");
  const [listo, setListo] = useState("");

  const sinUsuario = Boolean(sesion && nueva && !nueva.toLowerCase().includes(sesion.usuario.toLowerCase()));

  async function guardar(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setListo("");

    if (nueva !== confirmacion) {
      setError("La confirmación no coincide con la nueva contraseña.");
      return;
    }

    try {
      setGuardando(true);
      const r = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actual, nueva, confirmacion }),
      });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error ?? "No fue posible cambiar la contraseña.");

      setActual("");
      setNueva("");
      setConfirmacion("");

      if (obligatorio) {
        window.location.assign(json.destino ?? "/inicio");
        return;
      }
      setListo("Contraseña actualizada. Las demás sesiones abiertas con tu cuenta se cerraron.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error cambiando la contraseña.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <main className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Cambiar contraseña</h1>
          <p className="page-subtitle">
            {obligatorio
              ? "Por seguridad, debes reemplazar la contraseña temporal antes de usar el sistema."
              : "Actualiza la contraseña de tu cuenta. Se cerrarán tus otras sesiones abiertas."}
          </p>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Credenciales</h2>
              <p className="panel-subtitle">Cuenta: <span className="font-mono text-ink">{sesion?.usuario}</span></p>
            </div>
          </div>

          <form onSubmit={guardar} className="space-y-5 p-5">
            {error && (
              <div role="alert" className="notice notice-danger">
                <CircleAlert size={17} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {listo && (
              <div role="status" className="notice notice-ok">
                <CheckCircle2 size={17} className="mt-0.5 shrink-0" />
                <span>{listo}</span>
              </div>
            )}

            <label className="block">
              <span className="field-label">{obligatorio ? "Clave temporal recibida" : "Contraseña actual"}</span>
              <input type="password" value={actual} onChange={(e) => setActual(e.target.value)} autoComplete="current-password" className="field h-11" required />
            </label>
            <label className="block">
              <span className="field-label">Nueva contraseña</span>
              <input type="password" value={nueva} onChange={(e) => setNueva(e.target.value)} autoComplete="new-password" className="field h-11" required />
            </label>
            <label className="block">
              <span className="field-label">Confirmar nueva contraseña</span>
              <input type="password" value={confirmacion} onChange={(e) => setConfirmacion(e.target.value)} autoComplete="new-password" className="field h-11" required />
            </label>

            <ul className="space-y-1.5 text-sm">
              {[...REGLAS.map((r) => ({ texto: r.texto, ok: r.ok(nueva) })), { texto: "No contiene el nombre de usuario", ok: sinUsuario }, { texto: "Ambas contraseñas coinciden", ok: Boolean(nueva) && nueva === confirmacion }].map((r) => (
                <li key={r.texto} className={`flex items-center gap-2 ${r.ok ? "text-ok" : "text-muted"}`}>
                  <CheckCircle2 size={15} className={r.ok ? "" : "opacity-40"} />
                  {r.texto}
                </li>
              ))}
            </ul>

            <div className="flex justify-end border-t border-line pt-5">
              <button type="submit" disabled={guardando} className="btn btn-primary">
                <KeyRound size={16} />
                {guardando ? "Guardando…" : "Actualizar contraseña"}
              </button>
            </div>
          </form>
        </section>

        <aside className="panel h-fit p-5 text-sm leading-6 text-ink-2">
          <div className="flex items-center gap-2 font-semibold text-ink">
            <ShieldCheck size={17} className="text-brass" />
            Recomendaciones
          </div>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-muted">
            <li>Usa una frase larga que no utilices en otros sistemas, por ejemplo cuatro palabras al azar. No hace falta agregar símbolos.</li>
            <li>Se rechazan claves comunes o relacionadas con la empresa, la mina o el sistema.</li>
            <li>No compartas tu cuenta: cada operación queda registrada a tu nombre en la auditoría.</li>
            <li>Tras 5 intentos fallidos la cuenta se bloquea por 15 minutos.</li>
            <li>La sesión se cierra automáticamente después de 8 horas.</li>
          </ul>
        </aside>
      </div>
    </main>
  );
}
