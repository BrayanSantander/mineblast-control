"use client";

import { useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  Clock3,
  Copy,
  Inbox,
  Info,
  KeyRound,
  Lock,
  LockOpen,
  Mail,
  MailCheck,
  Pencil,
  Power,
  RefreshCw,
  Send,
  ShieldCheck,
  ShieldOff,
  UserPlus,
  X,
} from "lucide-react";

import { useSesion } from "@/components/SesionContext";
import { DESCRIPCION_ROL, NOMBRE_ROL, ROLES, obtenerPermisos, type RolUsuario } from "@/lib/usuarios";
import { useAlMontar } from "@/lib/al-montar";

type Cuenta = {
  id: string;
  usuario: string;
  nombre: string;
  cargo: string | null;
  correo: string | null;
  rol: RolUsuario;
  activo: number;
  debe_cambiar_password: number;
  mfa_activo: number;
  password_temporal_expira: string | null;
  bloqueado_hasta: string | null;
  ultimo_acceso: string | null;
  creado_en: string;
  sesiones_activas: number;
};

type Solicitud = {
  id: number;
  usuario_id: string;
  creada_en: string;
  usuario: string;
  nombre: string;
  correo: string | null;
  rol: RolUsuario;
};

type Credencial = {
  usuario: string;
  nombre: string;
  correo: string | null;
  password: string;
  expira: string;
  asunto: string;
  texto: string;
};

type Envio = { enviado: true } | { enviado: false; motivo: string } | null;

type EstadoCorreo = { configurado: boolean; remitente: string | null };

const vacio = { usuario: "", nombre: "", cargo: "", correo: "", rol: "JEFE_TURNO" as RolUsuario, enviarCorreo: true };

const esCorreo = (v: string) => /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i.test(v.trim());

function aFecha(valor: string) {
  return new Date(valor.includes("T") ? valor : valor.replace(" ", "T") + "Z");
}

function fechaHora(valor: string | null) {
  if (!valor) return "Nunca";
  return new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short" }).format(aFecha(valor));
}

function fechaLarga(valor: string) {
  return new Intl.DateTimeFormat("es-CL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(
    aFecha(valor)
  );
}

function estaBloqueada(c: Cuenta) {
  return Boolean(c.bloqueado_hasta && new Date(c.bloqueado_hasta).getTime() > Date.now());
}

function temporalVencida(c: Cuenta) {
  return c.debe_cambiar_password === 1 && Boolean(c.password_temporal_expira) && new Date(c.password_temporal_expira!).getTime() <= Date.now();
}

export default function UsuariosPage() {
  const sesion = useSesion();
  const [cuentas, setCuentas] = useState<Cuenta[]>([]);
  const [solicitudes, setSolicitudes] = useState<Solicitud[]>([]);
  const [correo, setCorreo] = useState<EstadoCorreo>({ configurado: false, remitente: null });
  const [horas, setHoras] = useState(72);
  const [cargando, setCargando] = useState(true);
  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const [nueva, setNueva] = useState<typeof vacio | null>(null);
  const [editar, setEditar] = useState<{ cuenta: Cuenta; nombre: string; cargo: string; correo: string } | null>(null);
  const [confirmarClave, setConfirmarClave] = useState<{ cuenta: Pick<Cuenta, "id" | "usuario" | "nombre" | "correo">; enviarCorreo: boolean } | null>(null);
  const [resultado, setResultado] = useState<{ credencial: Credencial; envio: Envio } | null>(null);

  async function cargar() {
    setCargando(true);
    try {
      const r = await fetch("/api/admin/usuarios", { cache: "no-store" });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error);
      setCuentas(json.datos ?? []);
      setSolicitudes(json.solicitudes ?? []);
      if (json.correo) setCorreo(json.correo);
      if (json.horasVigencia) setHoras(json.horasVigencia);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No fue posible cargar las cuentas.");
    } finally {
      setCargando(false);
    }
  }

  useAlMontar(cargar);

  async function enviar(metodo: "POST" | "PATCH", cuerpo: object) {
    setMensaje("");
    setError("");
    setOcupado(true);
    try {
      const r = await fetch("/api/admin/usuarios", {
        method: metodo,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
      });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error ?? "No fue posible completar la acción.");
      if (json.credencial) {
        setResultado({ credencial: json.credencial, envio: json.envio ?? null });
      } else {
        setMensaje(json.mensaje);
      }
      await cargar();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error en la operación.");
      return false;
    } finally {
      setOcupado(false);
    }
  }

  const activas = cuentas.filter((c) => c.activo === 1).length;
  const bloqueadas = cuentas.filter(estaBloqueada).length;
  const conTemporal = cuentas.filter((c) => c.activo === 1 && c.debe_cambiar_password === 1).length;

  return (
    <main className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Usuarios y roles</h1>
          <p className="page-subtitle">
            Crea cuentas, asigna perfiles y entrega claves temporales de acceso. Cada clave vence en {horas} horas y el
            usuario debe reemplazarla por una propia al ingresar.
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={cargar} disabled={cargando} className="btn btn-secondary">
            <RefreshCw size={16} className={cargando ? "animate-spin" : ""} />
            Actualizar
          </button>
          <button type="button" onClick={() => setNueva({ ...vacio, enviarCorreo: correo.configurado })} className="btn btn-primary">
            <UserPlus size={16} />
            Nueva cuenta
          </button>
        </div>
      </header>

      {correo.configurado ? (
        <div className="notice notice-ok mb-5">
          <MailCheck size={17} className="mt-0.5 shrink-0" />
          <span>
            Envío por correo activo. Las claves temporales se envían desde <b className="font-semibold">{correo.remitente}</b> al
            correo registrado en cada cuenta.
          </span>
        </div>
      ) : (
        <div className="notice notice-info mb-5">
          <Info size={17} className="mt-0.5 shrink-0" />
          <span>
            El envío automático de claves por correo no está activado. Al generar una clave podrás copiarla o abrirla en tu
            programa de correo para enviarla. Para activarlo, pide al encargado de informática que configure la cuenta de correo
            del sistema (manual de instalación).
          </span>
        </div>
      )}

      <section className="metric-grid mb-6 grid-cols-2 lg:grid-cols-4">
        <div className="metric"><p className="metric-label">Cuentas activas</p><p className="metric-value tnum">{activas}<span className="ml-1 text-sm font-normal text-faint">de {cuentas.length}</span></p></div>
        <div className="metric"><p className="metric-label">Solicitudes pendientes</p><p className={`metric-value tnum ${solicitudes.length ? "text-brass" : ""}`}>{solicitudes.length}</p></div>
        <div className="metric"><p className="metric-label">Con clave temporal</p><p className="metric-value tnum">{conTemporal}</p></div>
        <div className="metric"><p className="metric-label">Bloqueadas por intentos</p><p className="metric-value tnum">{bloqueadas}</p></div>
      </section>

      {mensaje && (
        <div role="status" className="notice notice-ok mb-5"><CheckCircle2 size={17} className="mt-0.5 shrink-0" /><span>{mensaje}</span></div>
      )}
      {error && (
        <div role="alert" className="notice notice-danger mb-5"><CircleAlert size={17} className="mt-0.5 shrink-0" /><span>{error}</span></div>
      )}

      {solicitudes.length > 0 && (
        <section className="panel mb-6 overflow-hidden border-brass/40">
          <div className="panel-head">
            <div className="flex items-center gap-3">
              <span className="kpi-icono h-9 w-9 bg-brand-soft text-brass"><Inbox size={17} /></span>
              <div>
                <h2 className="panel-title">Solicitudes de clave temporal</h2>
                <p className="panel-subtitle">Usuarios que pidieron acceso desde «¿Olvidaste tu contraseña?».</p>
              </div>
            </div>
          </div>
          <ul className="divide-y divide-line">
            {solicitudes.map((s) => (
              <li key={s.id} className="flex flex-col gap-3 px-6 py-4 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink">
                    {s.nombre} <span className="ml-1 font-mono text-[13px] font-normal text-muted">{s.usuario}</span>
                  </p>
                  <p className="mt-0.5 text-[13px] text-muted">
                    {NOMBRE_ROL[s.rol]} · {s.correo ?? "sin correo registrado"} · pedida el {fechaHora(s.creada_en)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => enviar("PATCH", { id: s.usuario_id, accion: "descartar_solicitud" })}
                    className="btn btn-ghost btn-sm"
                  >
                    Descartar
                  </button>
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() =>
                      setConfirmarClave({
                        cuenta: { id: s.usuario_id, usuario: s.usuario, nombre: s.nombre, correo: s.correo },
                        enviarCorreo: correo.configurado && Boolean(s.correo),
                      })
                    }
                    className="btn btn-primary btn-sm"
                  >
                    <Send size={14} /> Enviar clave temporal
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel overflow-hidden">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Cuentas</h2>
            <p className="panel-subtitle">Cambiar el rol, desactivar una cuenta o enviarle una clave temporal cierra sus sesiones abiertas.</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Usuario</th>
                <th>Nombre y contacto</th>
                <th>Rol</th>
                <th>Estado y último acceso</th>
                <th className="text-right">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {cuentas.map((c) => {
                const propia = c.id === sesion?.id;
                const bloqueada = estaBloqueada(c);
                const vencida = temporalVencida(c);
                return (
                  <tr key={c.id}>
                    <td>
                      <span className="font-mono text-[13px] text-ink">{c.usuario}</span>
                      <span className="block text-xs text-faint">{c.id}</span>
                    </td>
                    <td>
                      <span className="font-medium text-ink">{c.nombre}</span>
                      <span className="block text-xs text-muted">{c.cargo || "—"}</span>
                      <span className={`mt-0.5 flex items-center gap-1 text-xs ${c.correo ? "text-ink-2" : "text-faint"}`}>
                        <Mail size={12} /> {c.correo ?? "Sin correo"}
                      </span>
                    </td>
                    <td>
                      <select
                        value={c.rol}
                        disabled={ocupado}
                        onChange={(e) => enviar("PATCH", { id: c.id, accion: "actualizar", rol: e.target.value })}
                        className="mine-select h-9 min-w-44 text-[13px]"
                        aria-label={`Rol de ${c.usuario}`}
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>{NOMBRE_ROL[r]}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <div className="flex max-w-[15rem] flex-wrap gap-1.5">
                        {c.activo === 1 ? <span className="badge badge-ok">Activa</span> : <span className="badge badge-neutral">Desactivada</span>}
                        {bloqueada && <span className="badge badge-danger"><Lock size={12} /> Bloqueada</span>}
                        {c.debe_cambiar_password === 1 &&
                          (vencida ? (
                            <span className="badge badge-danger"><Clock3 size={12} /> Clave temporal vencida</span>
                          ) : (
                            <span className="badge badge-warn">
                              <Clock3 size={12} /> Clave temporal
                            </span>
                          ))}
                        {c.mfa_activo === 1 && <span className="badge badge-ok"><ShieldCheck size={12} /> 2 pasos</span>}
                        {c.sesiones_activas > 0 && <span className="badge badge-info">En sesión</span>}
                      </div>
                      {c.debe_cambiar_password === 1 && c.password_temporal_expira && !vencida && (
                        <span className="mt-1 block text-xs text-faint">Vence {fechaHora(c.password_temporal_expira)}</span>
                      )}
                      <span className="mt-1 block text-xs text-faint">Último acceso: {fechaHora(c.ultimo_acceso)}</span>
                    </td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        {bloqueada && (
                          <button type="button" disabled={ocupado} onClick={() => enviar("PATCH", { id: c.id, accion: "desbloquear" })} className="btn btn-secondary btn-sm">
                            <LockOpen size={14} /> Desbloquear
                          </button>
                        )}
                        {c.mfa_activo === 1 && !propia && (
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => enviar("PATCH", { id: c.id, accion: "restablecer_mfa" })}
                            className="btn btn-secondary btn-sm"
                            title="Teléfono perdido o cambiado: quita el segundo factor para que la persona lo active de nuevo"
                          >
                            <ShieldOff size={14} /> Restablecer 2 pasos
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={ocupado || propia || c.activo !== 1}
                          onClick={() => setConfirmarClave({ cuenta: c, enviarCorreo: correo.configurado && Boolean(c.correo) })}
                          className="btn btn-secondary btn-sm"
                          title={propia ? "Para tu cuenta usa «Contraseña» en el menú lateral" : c.activo !== 1 ? "Activa la cuenta primero" : "Generar y enviar una clave temporal"}
                        >
                          <KeyRound size={14} /> Enviar clave
                        </button>
                        <button
                          type="button"
                          disabled={ocupado}
                          onClick={() => setEditar({ cuenta: c, nombre: c.nombre, cargo: c.cargo ?? "", correo: c.correo ?? "" })}
                          className="btn btn-ghost btn-sm"
                          aria-label={`Editar ${c.usuario}`}
                          title="Editar datos"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          disabled={ocupado || propia}
                          onClick={() => enviar("PATCH", { id: c.id, accion: c.activo === 1 ? "desactivar" : "activar" })}
                          className="btn btn-ghost btn-sm"
                          aria-label={c.activo === 1 ? `Desactivar ${c.usuario}` : `Activar ${c.usuario}`}
                          title={propia ? "No puedes desactivar tu propia cuenta" : c.activo === 1 ? "Desactivar" : "Activar"}
                        >
                          <Power size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!cargando && cuentas.length === 0 && (
                <tr><td colSpan={5} className="table-empty">No hay cuentas registradas.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {ROLES.map((r) => (
          <div key={r} className="panel p-5">
            <p className="text-sm font-semibold text-ink">{NOMBRE_ROL[r]}</p>
            <p className="mt-1 text-[13px] leading-5 text-muted">{DESCRIPCION_ROL[r]}</p>
            <p className="mt-3 text-xs text-faint">{obtenerPermisos(r).length} permisos · {cuentas.filter((c) => c.rol === r && c.activo === 1).length} cuenta(s) activa(s)</p>
          </div>
        ))}
      </section>

      {/* ---------------- Nueva cuenta ---------------- */}
      {nueva && (
        <Dialogo titulo="Nueva cuenta" onCerrar={() => setNueva(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const datos = { ...nueva, enviarCorreo: nueva.enviarCorreo && correo.configurado && esCorreo(nueva.correo) };
              if (await enviar("POST", datos)) setNueva(null);
            }}
            className="space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block"><span className="field-label">Nombre completo</span><input className="field h-10" value={nueva.nombre} onChange={(e) => setNueva({ ...nueva, nombre: e.target.value })} placeholder="María Rojas" required autoFocus /></label>
              <label className="block"><span className="field-label">Usuario</span><input className="field h-10 font-mono" value={nueva.usuario} onChange={(e) => setNueva({ ...nueva, usuario: e.target.value.toLowerCase().replace(/\s/g, "") })} placeholder="maria.rojas" required /></label>
            </div>
            <label className="block"><span className="field-label">Correo electrónico</span><input type="email" className="field h-10" value={nueva.correo} onChange={(e) => setNueva({ ...nueva, correo: e.target.value })} placeholder="maria.rojas@holesteck.cl" /></label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block"><span className="field-label">Cargo</span><input className="field h-10" value={nueva.cargo} onChange={(e) => setNueva({ ...nueva, cargo: e.target.value })} placeholder="Jefa de Turno B" /></label>
              <label className="block"><span className="field-label">Rol</span>
                <select className="mine-select h-10" value={nueva.rol} onChange={(e) => setNueva({ ...nueva, rol: e.target.value as RolUsuario })}>
                  {ROLES.map((r) => <option key={r} value={r}>{NOMBRE_ROL[r]}</option>)}
                </select>
              </label>
            </div>
            <p className="text-xs leading-5 text-muted">{DESCRIPCION_ROL[nueva.rol]}</p>

            <div className="rounded-lg border border-line bg-sunken px-4 py-3">
              <p className="flex items-center gap-2 text-sm font-medium text-ink"><KeyRound size={15} className="text-brass" /> Clave temporal</p>
              <p className="mt-1 text-[13px] leading-5 text-muted">
                El sistema genera una clave segura que vence en {horas} horas. Se mostrará una sola vez al crear la cuenta.
              </p>
              <CasillaCorreo
                marcada={nueva.enviarCorreo}
                onCambiar={(v) => setNueva({ ...nueva, enviarCorreo: v })}
                configurado={correo.configurado}
                tieneCorreo={esCorreo(nueva.correo)}
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-line pt-4">
              <button type="button" className="btn btn-secondary" onClick={() => setNueva(null)}>Cancelar</button>
              <button type="submit" disabled={ocupado} className="btn btn-primary"><UserPlus size={16} /> Crear cuenta</button>
            </div>
          </form>
        </Dialogo>
      )}

      {/* ---------------- Confirmar clave temporal ---------------- */}
      {confirmarClave && (
        <Dialogo titulo="Enviar clave temporal" onCerrar={() => setConfirmarClave(null)}>
          <div className="space-y-4">
            <p className="text-sm leading-6 text-ink-2">
              Se generará una clave temporal nueva para <b className="text-ink">{confirmarClave.cuenta.nombre}</b>{" "}
              (<span className="font-mono">{confirmarClave.cuenta.usuario}</span>). La clave anterior dejará de funcionar, se cerrarán
              sus sesiones abiertas y deberá crear una contraseña propia al ingresar.
            </p>
            <div className="rounded-lg border border-line bg-sunken px-4 py-3">
              <CasillaCorreo
                marcada={confirmarClave.enviarCorreo}
                onCambiar={(v) => setConfirmarClave({ ...confirmarClave, enviarCorreo: v })}
                configurado={correo.configurado}
                tieneCorreo={Boolean(confirmarClave.cuenta.correo)}
                correo={confirmarClave.cuenta.correo}
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-line pt-4">
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmarClave(null)}>Cancelar</button>
              <button
                type="button"
                disabled={ocupado}
                className="btn btn-primary"
                onClick={async () => {
                  const { cuenta, enviarCorreo } = confirmarClave;
                  if (await enviar("PATCH", { id: cuenta.id, accion: "clave_temporal", enviarCorreo: enviarCorreo && correo.configurado && Boolean(cuenta.correo) })) {
                    setConfirmarClave(null);
                  }
                }}
              >
                <KeyRound size={16} /> Generar clave
              </button>
            </div>
          </div>
        </Dialogo>
      )}

      {/* ---------------- Editar ---------------- */}
      {editar && (
        <Dialogo titulo={`Editar cuenta · ${editar.cuenta.usuario}`} onCerrar={() => setEditar(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (await enviar("PATCH", { id: editar.cuenta.id, accion: "actualizar", nombre: editar.nombre, cargo: editar.cargo, correo: editar.correo })) {
                setEditar(null);
              }
            }}
            className="space-y-4"
          >
            <label className="block"><span className="field-label">Nombre completo</span><input className="field h-10" value={editar.nombre} onChange={(e) => setEditar({ ...editar, nombre: e.target.value })} required /></label>
            <label className="block"><span className="field-label">Correo electrónico</span><input type="email" className="field h-10" value={editar.correo} onChange={(e) => setEditar({ ...editar, correo: e.target.value })} placeholder="nombre@holesteck.cl" /></label>
            <label className="block"><span className="field-label">Cargo</span><input className="field h-10" value={editar.cargo} onChange={(e) => setEditar({ ...editar, cargo: e.target.value })} /></label>
            <div className="flex justify-end gap-2 border-t border-line pt-4">
              <button type="button" className="btn btn-secondary" onClick={() => setEditar(null)}>Cancelar</button>
              <button type="submit" disabled={ocupado} className="btn btn-primary">Guardar cambios</button>
            </div>
          </form>
        </Dialogo>
      )}

      {/* ---------------- Resultado: credencial generada ---------------- */}
      {resultado && <DialogoCredencial {...resultado} onCerrar={() => setResultado(null)} />}
    </main>
  );
}

function CasillaCorreo({
  marcada,
  onCambiar,
  configurado,
  tieneCorreo,
  correo,
}: {
  marcada: boolean;
  onCambiar: (v: boolean) => void;
  configurado: boolean;
  tieneCorreo: boolean;
  correo?: string | null;
}) {
  const disponible = configurado && tieneCorreo;
  return (
    <label className={`mt-3 flex items-start gap-2.5 text-sm ${disponible ? "cursor-pointer text-ink-2" : "text-faint"}`}>
      <input
        type="checkbox"
        checked={disponible && marcada}
        disabled={!disponible}
        onChange={(e) => onCambiar(e.target.checked)}
        className="mt-0.5 h-4 w-4 accent-[var(--brand)]"
      />
      <span>
        Enviar la clave por correo{correo ? <> a <b className="font-medium text-ink">{correo}</b></> : null}
        {!configurado && <span className="block text-xs">El envío automático no está configurado: podrás copiarla o abrirla en tu correo.</span>}
        {configurado && !tieneCorreo && <span className="block text-xs">Registra un correo válido para enviarla automáticamente.</span>}
      </span>
    </label>
  );
}

function DialogoCredencial({ credencial, envio, onCerrar }: { credencial: Credencial; envio: Envio; onCerrar: () => void }) {
  const [copiado, setCopiado] = useState<"" | "clave" | "mensaje">("");

  async function copiar(texto: string, que: "clave" | "mensaje") {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(que);
      setTimeout(() => setCopiado(""), 2000);
    } catch {
      /* portapapeles no disponible */
    }
  }

  const mailto = `mailto:${encodeURIComponent(credencial.correo ?? "")}?subject=${encodeURIComponent(credencial.asunto)}&body=${encodeURIComponent(credencial.texto)}`;

  return (
    <Dialogo titulo="Clave temporal generada" onCerrar={onCerrar}>
      <div className="space-y-4">
        {envio?.enviado ? (
          <div className="notice notice-ok"><MailCheck size={17} className="mt-0.5 shrink-0" /><span>Enviada por correo a <b className="font-semibold">{credencial.correo}</b>.</span></div>
        ) : envio && !envio.enviado ? (
          <div className="notice notice-danger"><CircleAlert size={17} className="mt-0.5 shrink-0" /><span>No se pudo enviar el correo. Entrega la clave por otro medio: cópiala o ábrela en tu programa de correo.</span></div>
        ) : (
          <div className="notice notice-info"><Info size={17} className="mt-0.5 shrink-0" /><span>Entrega esta clave al usuario por un canal seguro: ábrela en tu correo o cópiala.</span></div>
        )}

        <dl className="overflow-hidden rounded-lg border border-line bg-sunken">
          <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
            <dt className="text-[13px] text-muted">Usuario</dt>
            <dd className="font-mono text-[15px] text-ink">{credencial.usuario}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
            <dt className="text-[13px] text-muted">Clave temporal</dt>
            <dd className="flex items-center gap-2">
              <span className="font-mono text-lg font-semibold tracking-wide text-white">{credencial.password}</span>
              <button type="button" onClick={() => copiar(credencial.password, "clave")} className="btn btn-ghost btn-sm" aria-label="Copiar clave">
                {copiado === "clave" ? <CheckCircle2 size={14} className="text-ok" /> : <Copy size={14} />}
              </button>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-[13px] text-muted">Vence</dt>
            <dd className="text-[13px] text-warn">{fechaLarga(credencial.expira)}</dd>
          </div>
        </dl>

        <p className="text-xs leading-5 text-faint">
          Por seguridad, esta clave no se vuelve a mostrar. Si se pierde, genera una nueva.
        </p>

        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <button type="button" className="btn btn-secondary" onClick={() => copiar(credencial.texto, "mensaje")}>
            {copiado === "mensaje" ? <CheckCircle2 size={16} className="text-ok" /> : <Copy size={16} />} Copiar mensaje
          </button>
          {!envio?.enviado && (
            <a href={mailto} className="btn btn-secondary">
              <Mail size={16} /> Abrir en mi correo
            </a>
          )}
          <button type="button" className="btn btn-primary" onClick={onCerrar}>Listo</button>
        </div>
      </div>
    </Dialogo>
  );
}

function Dialogo({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={titulo}>
      <button type="button" aria-label="Cerrar" onClick={onCerrar} className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" />
      <div className="relative max-h-[calc(100vh-2rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-line-strong bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold text-ink">{titulo}</h2>
          <button type="button" onClick={onCerrar} className="flex h-8 w-8 items-center justify-center rounded-md text-faint hover:bg-sunken" aria-label="Cerrar">
            <X size={17} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
