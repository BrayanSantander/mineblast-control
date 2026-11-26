"use client";

import { useState } from "react";

import {
  ArrowRight,
  CircleAlert,
  Eye,
  EyeOff,
  History,
  Info,
  Layers,
  LockKeyhole,
  MailCheck,
  Scale,
  Send,
  ShieldCheck,
  User,
} from "lucide-react";

import { Logo } from "@/components/Logo";
import { useAlMontar } from "@/lib/al-montar";

const CLAVE_USUARIO_RECORDADO = "mineblast.usuario";
const MOSTRAR_CUENTAS_DEMO =
  process.env.NEXT_PUBLIC_MINEBLAST_CUENTAS_DEMO === "1" && process.env.NODE_ENV !== "production";


/* Solo se acepta un destino interno, para no redirigir fuera del sistema. */
function destinoSeguro(valor: string | null) {
  if (!valor || !valor.startsWith("/") || valor.startsWith("//") || valor.startsWith("/login")) {
    return null;
  }
  return valor;
}

export default function LoginPage() {
  const [usuario, setUsuario] = useState("");
  const [password, setPassword] = useState("");
  const [codigo, setCodigo] = useState("");
  const [pideCodigo, setPideCodigo] = useState(false);
  const [recordar, setRecordar] = useState(true);
  const [mostrarPassword, setMostrarPassword] = useState(false);
  const [mayusculas, setMayusculas] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [ayuda, setAyuda] = useState(false);
  const [solicitud, setSolicitud] = useState<{ estado: "inactiva" | "enviando" | "lista" | "error"; texto?: string }>({
    estado: "inactiva",
  });

  useAlMontar(() => {
    try {
      const guardado = window.localStorage.getItem(CLAVE_USUARIO_RECORDADO);
      if (guardado) setUsuario(guardado);
    } catch {
      /* almacenamiento no disponible */
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get("motivo") === "expirada") {
      setAviso("Tu sesión expiró. Ingresa nuevamente para continuar.");
    } else if (params.get("motivo") === "cerrada") {
      setAviso("Cerraste sesión correctamente.");
    } else if (params.get("siguiente")) {
      setAviso("Ingresa para acceder a la página solicitada.");
    }
  });

  async function solicitarClave() {
    if (!usuario.trim()) {
      setSolicitud({ estado: "error", texto: "Escribe tu nombre de usuario en el campo «Usuario»." });
      return;
    }
    setSolicitud({ estado: "enviando" });
    try {
      const r = await fetch("/api/auth/solicitar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usuario: usuario.trim() }),
      });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error ?? "No fue posible registrar la solicitud.");
      setSolicitud({ estado: "lista", texto: json.mensaje });
    } catch (e) {
      setSolicitud({ estado: "error", texto: e instanceof Error ? e.message : "No fue posible registrar la solicitud." });
    }
  }

  function detectarMayusculas(event: React.KeyboardEvent<HTMLInputElement>) {
    setMayusculas(event.getModifierState?.("CapsLock") ?? false);
  }

  async function iniciarSesion(event: React.FormEvent) {
    event.preventDefault();

    if (!usuario.trim() || !password) {
      setError("Ingresa tu usuario y contraseña.");
      return;
    }

    try {
      setCargando(true);
      setError("");
      setAviso("");

      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usuario: usuario.trim(), password, ...(pideCodigo ? { codigo } : {}) }),
      });

      const json = await response.json();

      // Cuenta con verificación en dos pasos: se pide el código sin borrar la contraseña.
      if (json.codigo === "MFA_REQUERIDO" || json.codigo === "MFA_INVALIDO") {
        setPideCodigo(true);
        setCodigo("");
        if (json.codigo === "MFA_INVALIDO") setError(json.error);
        else setAviso(json.error);
        setCargando(false);
        return;
      }

      if (!response.ok) {
        throw new Error(json.error ?? "No fue posible iniciar sesión.");
      }

      try {
        if (recordar) window.localStorage.setItem(CLAVE_USUARIO_RECORDADO, usuario.trim());
        else window.localStorage.removeItem(CLAVE_USUARIO_RECORDADO);
      } catch {
        /* almacenamiento no disponible */
      }

      const siguiente = destinoSeguro(new URLSearchParams(window.location.search).get("siguiente"));
      const destino =
        json.usuario?.debeCambiarPassword || json.usuario?.debeActivarMfa ? json.destino : siguiente ?? json.destino ?? "/inicio";

      // Navegación completa: la nueva cookie de sesión se envía desde la primera solicitud.
      window.location.assign(destino);
    } catch (e) {
      setPassword("");
      setCodigo("");
      setPideCodigo(false);
      setError(e instanceof Error ? e.message : "Error iniciando sesión.");
      setCargando(false);
    }
  }

  return (
    <main className="grid min-h-screen bg-canvas lg:grid-cols-[minmax(0,1fr)_minmax(460px,540px)]">
      {/* Panel visual: faena de Mina Tránsito (solo escritorio) */}
      <section aria-hidden="true" className="login-foto relative hidden overflow-hidden lg:block">
        <div className="relative z-10 flex h-full flex-col justify-between p-12 xl:p-16">
          <span className="inline-flex w-fit items-center gap-2 rounded-full border border-white/15 bg-black/30 px-3.5 py-1.5 text-xs font-medium tracking-wide text-white/80 backdrop-blur-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-brass" />
            Holesteck Ltda. · Mina Tránsito
          </span>

          <div className="max-w-xl">
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-brass">Plataforma de gestión de explosivos</p>
            <h2 className="mt-4 text-[2.25rem] font-semibold leading-[1.15] tracking-tight text-white xl:text-[2.6rem]">
              Cada kilo de explosivo, registrado desde el polvorín hasta el disparo.
            </h2>
            <p className="mt-5 max-w-lg text-[15px] leading-7 text-white/70">
              Vales, despachos, devoluciones y conciliación de inventario en un solo sistema, con indicadores
              de consumo y costo por metro de avance.
            </p>

            <ul className="mt-10 grid grid-cols-3 gap-6 border-t border-white/15 pt-8">
              {[
                { icono: Layers, titulo: "Trazabilidad por lote", texto: "Del ingreso al consumo" },
                { icono: Scale, titulo: "Conciliación diaria", texto: "Físico vs. sistema" },
                { icono: History, titulo: "Auditoría inmutable", texto: "Quién, qué y cuándo" },
              ].map(({ icono: Icono, titulo, texto }) => (
                <li key={titulo}>
                  <Icono size={20} strokeWidth={1.8} className="text-brass" />
                  <p className="mt-3 text-sm font-semibold text-white">{titulo}</p>
                  <p className="mt-0.5 text-[13px] text-white/55">{texto}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Panel de acceso */}
      <section className="relative flex min-h-screen flex-col border-line bg-surface lg:border-l">
        <div className="flex flex-1 items-center justify-center px-6 py-12 sm:px-12">
          <div className="w-full max-w-[380px]">
            <Logo alto={64} />

            <h1 className="mt-10 text-[1.75rem] font-semibold tracking-tight text-white">Iniciar sesión</h1>
            <p className="mt-2 text-[15px] leading-6 text-ink-2">
              Ingresa con la cuenta asignada por el administrador del sistema.
            </p>

            {aviso && !error && (
              <div role="status" className="notice notice-info mt-6">
                <Info size={17} className="mt-0.5 shrink-0" />
                <span>{aviso}</span>
              </div>
            )}

            {error && (
              <div role="alert" className="notice notice-danger mt-6">
                <CircleAlert size={17} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={iniciarSesion} className="mt-8 space-y-5" noValidate>
              <label className="block">
                <span className="mb-2 block text-sm font-medium text-ink">Usuario</span>
                <div className="relative">
                  <User size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
                  <input
                    value={usuario}
                    onChange={(e) => setUsuario(e.target.value)}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoFocus
                    className="field h-12 pl-11 text-[15px]"
                    placeholder="nombre.apellido"
                  />
                </div>
              </label>

              <label className="block">
                <span className="mb-2 flex items-center justify-between text-sm font-medium text-ink">
                  Contraseña
                  <button
                    type="button"
                    onClick={() => setAyuda((v) => !v)}
                    className="text-[13px] font-medium text-brass transition-colors hover:text-brass-ink"
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </span>
                <div className="relative">
                  <LockKeyhole size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
                  <input
                    type={mostrarPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyUp={detectarMayusculas}
                    onKeyDown={detectarMayusculas}
                    autoComplete="current-password"
                    className="field h-12 pl-11 pr-12 text-[15px]"
                    placeholder="••••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setMostrarPassword((v) => !v)}
                    aria-label={mostrarPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                    className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-faint transition-colors hover:bg-raised hover:text-ink"
                  >
                    {mostrarPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
                {mayusculas && <span className="mt-1.5 block text-xs font-medium text-warn">Bloq Mayús está activado.</span>}
              </label>

              {pideCodigo && (
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-ink">Código de verificación</span>
                  <input
                    value={codigo}
                    onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    className="field h-12 font-mono text-[15px] tracking-[0.35em]"
                    placeholder="000000"
                    aria-describedby="ayuda-codigo"
                  />
                  <span id="ayuda-codigo" className="mt-1.5 block text-xs text-muted">
                    Lo muestra la aplicación autenticadora de tu teléfono y cambia cada 30 segundos.
                  </span>
                </label>
              )}

              {ayuda && (
                <div className="rounded-lg border border-line bg-sunken px-4 py-3.5 text-[13px] leading-5 text-ink-2">
                  {solicitud.estado === "lista" ? (
                    <p className="flex gap-2.5">
                      <MailCheck size={17} className="mt-0.5 shrink-0 text-ok" />
                      <span>{solicitud.texto}</span>
                    </p>
                  ) : (
                    <>
                      <p>
                        Escribe tu usuario y pide una <b className="font-medium text-ink">clave temporal</b>. El administrador la
                        enviará a tu correo; al ingresar con ella crearás una contraseña nueva.
                      </p>
                      {solicitud.estado === "error" && <p className="mt-2 text-danger">{solicitud.texto}</p>}
                      <button
                        type="button"
                        onClick={solicitarClave}
                        disabled={solicitud.estado === "enviando"}
                        className="btn btn-secondary btn-sm mt-3"
                      >
                        <Send size={14} />
                        {solicitud.estado === "enviando" ? "Enviando solicitud…" : "Solicitar clave temporal"}
                      </button>
                    </>
                  )}
                </div>
              )}

              <label className="flex w-fit cursor-pointer select-none items-center gap-2.5 text-sm text-ink-2">
                <input
                  type="checkbox"
                  checked={recordar}
                  onChange={(e) => setRecordar(e.target.checked)}
                  className="h-4 w-4 rounded accent-[var(--brand)]"
                />
                Recordar mi usuario en este equipo
              </label>

              <button type="submit" disabled={cargando} className="btn btn-primary h-12 w-full text-[15px]">
                {cargando ? "Verificando credenciales…" : "Iniciar sesión"}
                {!cargando && <ArrowRight size={17} />}
              </button>
            </form>

            {MOSTRAR_CUENTAS_DEMO && (
              <details className="mt-5 rounded-lg border border-dashed border-line-strong px-4 py-3 text-sm">
                <summary className="cursor-pointer select-none font-medium text-ink-2">Cuentas de prueba</summary>
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[13px]">
                  <dt className="text-muted">Supervisor</dt>
                  <dd className="font-mono text-ink">supervisor</dd>
                  <dt className="text-muted">Polvorín</dt>
                  <dd className="font-mono text-ink">polvorin</dd>
                  <dt className="text-muted">Jefe de turno</dt>
                  <dd className="font-mono text-ink">jefeturno</dd>
                  <dt className="text-muted">Administrador</dt>
                  <dd className="font-mono text-ink">admin</dd>
                </dl>
              </details>
            )}

            <div className="mt-8 flex gap-3 rounded-lg border border-line bg-sunken/60 px-4 py-3.5">
              <ShieldCheck size={18} className="mt-0.5 shrink-0 text-ok" />
              <p className="text-[12.5px] leading-5 text-muted">
                <span className="font-medium text-ink-2">Acceso restringido a personal autorizado.</span> La sesión
                expira a las 8 horas y cada ingreso queda registrado en la auditoría del sistema.
              </p>
            </div>
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-6 py-4 text-[12px] text-faint sm:px-12">
          <span>© 2026 Holesteck Ltda.</span>
          <span>MineBlast Control · versión 1.0</span>
        </footer>
      </section>
    </main>
  );
}
