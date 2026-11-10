"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, Copy, ShieldCheck, Smartphone } from "lucide-react";

import { useSesion } from "@/components/SesionContext";

type Estado = { activo: boolean; obligatorio: boolean };

/*
 * Verificación en dos pasos (TOTP). Obligatoria para Supervisor y
 * Administrador en producción; opcional para los demás perfiles.
 */
export default function SeguridadCuentaPage() {
  const sesion = useSesion();
  const [estado, setEstado] = useState<Estado | null>(null);
  const [clave, setClave] = useState<{ secreto: string; uri: string } | null>(null);
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState("");
  const [listo, setListo] = useState("");
  const [trabajando, setTrabajando] = useState(false);

  useEffect(() => {
    fetch("/api/auth/mfa", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setEstado({ activo: Boolean(j.activo), obligatorio: Boolean(j.obligatorio) }))
      .catch(() => setError("No fue posible consultar el estado de la verificación en dos pasos."));
  }, []);

  async function llamar(cuerpo: object) {
    setError("");
    setTrabajando(true);
    try {
      const r = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "No fue posible completar la acción.");
      return j;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error inesperado.");
      return null;
    } finally {
      setTrabajando(false);
    }
  }

  async function iniciar() {
    const j = await llamar({ accion: "iniciar" });
    if (j) setClave({ secreto: j.secreto, uri: j.uri });
  }

  async function confirmar(event: React.FormEvent) {
    event.preventDefault();
    const j = await llamar({ accion: "confirmar", codigo });
    if (!j) return;
    setClave(null);
    setCodigo("");
    setEstado((e) => (e ? { ...e, activo: true } : e));
    setListo("Verificación en dos pasos activada. Desde ahora, al ingresar se pedirá el código de tu teléfono.");
    if (sesion?.debeActivarMfa) setTimeout(() => window.location.assign(j.destino ?? "/inicio"), 1500);
  }

  const agrupada = clave?.secreto.match(/.{1,4}/g)?.join(" ") ?? "";

  return (
    <main className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Verificación en dos pasos</h1>
          <p className="page-subtitle">
            {estado?.obligatorio && !estado.activo
              ? "Tu perfil maneja aprobaciones y cuentas: por seguridad debes activar un segundo factor antes de continuar."
              : "Además de la contraseña, se pide un código de 6 dígitos que genera una aplicación en tu teléfono."}
          </p>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Estado</h2>
              <p className="panel-subtitle">
                Cuenta: <span className="font-mono text-ink">{sesion?.usuario}</span>
              </p>
            </div>
          </div>

          <div className="space-y-5 p-5">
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

            {estado?.activo && !listo && (
              <div className="notice notice-ok">
                <ShieldCheck size={17} className="mt-0.5 shrink-0" />
                <span>La verificación en dos pasos está activa. Si cambias o pierdes el teléfono, pide al administrador que la restablezca.</span>
              </div>
            )}

            {estado && !estado.activo && !clave && (
              <button type="button" onClick={iniciar} disabled={trabajando} className="btn btn-primary">
                <Smartphone size={16} />
                {trabajando ? "Generando…" : "Activar verificación en dos pasos"}
              </button>
            )}

            {clave && (
              <form onSubmit={confirmar} className="space-y-5">
                <ol className="list-decimal space-y-3 pl-5 text-sm leading-6 text-ink-2">
                  <li>
                    Instala en tu teléfono una aplicación autenticadora (Microsoft Authenticator, Google Authenticator u otra
                    compatible con TOTP).
                  </li>
                  <li>
                    Agrega una cuenta nueva con «Ingresar clave de configuración» y escribe esta clave (tipo: basada en tiempo):
                    <div className="mt-2 flex items-center gap-2">
                      <code className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-base tracking-wider text-ink">
                        {agrupada}
                      </code>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => navigator.clipboard?.writeText(clave.secreto)}
                        aria-label="Copiar clave"
                      >
                        <Copy size={15} />
                      </button>
                    </div>
                    <p className="mt-2 text-muted">
                      Si estás en el mismo teléfono, también puedes{" "}
                      <a href={clave.uri} className="underline">
                        abrir la aplicación con este enlace
                      </a>
                      .
                    </p>
                  </li>
                  <li>Escribe el código de 6 dígitos que muestra la aplicación.</li>
                </ol>

                <label className="block">
                  <span className="field-label">Código de verificación</span>
                  <input
                    value={codigo}
                    onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="\d{6}"
                    className="field h-11 font-mono tracking-[0.3em]"
                    required
                  />
                </label>

                <div className="flex justify-end border-t border-line pt-5">
                  <button type="submit" disabled={trabajando || codigo.length !== 6} className="btn btn-primary">
                    <ShieldCheck size={16} />
                    {trabajando ? "Verificando…" : "Confirmar y activar"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>

        <aside className="panel h-fit p-5 text-sm leading-6 text-ink-2">
          <div className="flex items-center gap-2 font-semibold text-ink">
            <ShieldCheck size={17} className="text-brass" />
            Cómo funciona
          </div>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-muted">
            <li>El código cambia cada 30 segundos y sirve una sola vez.</li>
            <li>La aplicación funciona sin señal: no necesita internet en el teléfono.</li>
            <li>Un código incorrecto cuenta como intento fallido; tras 5 la cuenta se bloquea 15 minutos.</li>
            <li>La clave se guarda cifrada (AES-256-GCM) en la base de datos.</li>
          </ul>
        </aside>
      </div>
    </main>
  );
}
