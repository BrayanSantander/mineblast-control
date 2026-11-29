"use client";

import { useState } from "react";
import Link from "next/link";

import { usePermiso, useSesion } from "@/components/SesionContext";
import { mensajeDeError } from "@/lib/cola-offline";
import {
  Ban,
  CheckCircle2,
  CircleAlert,
  Lock,
  Plus,
  RefreshCw,
  RotateCw,
  Truck,
} from "lucide-react";
import { useAlMontar } from "@/lib/al-montar";

type Vale = {
  id: number;
  registro_uuid: string;
  numero_vale: string;
  fecha_vale: string;
  fecha_disparo: string | null;
  turno: string;
  sector: string | null;
  labor: string;
  nivel: string | null;
  tipo: string | null;
  tipo_diagrama: string | null;
  supervisor: string | null;
  estado: string;
  solicitante_id: string | null;
  fuente_origen: string;
  sincronizado: number;
  fecha_sincronizacion: string | null;
  creado_en: string;
};

type EstadoSincronizacion = {
  vales: {
    pendientes: number;
    sincronizados: number;
  };

  movimientos: {
    pendientes: number;
    sincronizados: number;
  };
};

const TURNOS: Record<string, string> = {
  DIA: "Día",
  NOCHE: "Noche",
};

export default function ListaValesPage() {
  const puedeDespachar = usePermiso("DESPACHAR_VALE");
  const puedeCrear = usePermiso("CREAR_VALE");
  const puedeAnular = usePermiso("ANULAR_VALE");
  const sesion = useSesion();
  const [filtroEstado, setFiltroEstado] = useState("");
  const [cambiandoId, setCambiandoId] = useState<number | null>(null);

  const [vales, setVales] = useState<Vale[]>([]);
  const [buscar, setBuscar] = useState("");

  /* Búsqueda desde la barra superior: /vales/lista?buscar=123 */
  useAlMontar(() => {
    const q = new URLSearchParams(window.location.search).get("buscar");
    if (q) setBuscar(q);
  });

  const valesFiltrados = vales.filter(
    (v) =>
      (!filtroEstado || v.estado === filtroEstado) &&
      (!buscar.trim() ||
        `${v.numero_vale} ${v.labor} ${v.supervisor ?? ""} ${v.sector ?? ""}`
          .toLowerCase()
          .includes(buscar.trim().toLowerCase()))
  );

  const [estadoSincronizacion, setEstadoSincronizacion] =
    useState<EstadoSincronizacion | null>(null);

  const [cargando, setCargando] = useState(true);
  const [sincronizando, setSincronizando] = useState(false);

  const [despachandoId, setDespachandoId] =
    useState<number | null>(null);

  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");

  async function cargarDatos() {
    try {
      setCargando(true);
      setError("");

      const [respuestaVales, respuestaEstado] =
        await Promise.all([
          fetch("/api/vales", {
            cache: "no-store",
          }),

          fetch("/api/sincronizacion", {
            cache: "no-store",
          }),
        ]);

      const datosVales =
        await respuestaVales.json();

      const datosEstado =
        await respuestaEstado.json();

      if (!respuestaVales.ok) {
        throw new Error(
          datosVales.error ??
            "No fue posible cargar los vales."
        );
      }

      if (!respuestaEstado.ok) {
        throw new Error(
          datosEstado.error ??
            "No fue posible cargar el estado de envío a la central."
        );
      }

      setVales(datosVales.datos ?? []);
      setEstadoSincronizacion(datosEstado);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "No fue posible cargar los datos."
      );
    } finally {
      setCargando(false);
    }
  }

  useAlMontar(cargarDatos);

  const valesPendientes =
    estadoSincronizacion?.vales?.pendientes ?? 0;

  const valesSincronizados =
    estadoSincronizacion?.vales?.sincronizados ?? 0;

  const movimientosPendientes =
    estadoSincronizacion?.movimientos?.pendientes ?? 0;

  const movimientosSincronizados =
    estadoSincronizacion?.movimientos?.sincronizados ?? 0;

  const totalPendientes =
    valesPendientes + movimientosPendientes;

  const totalSincronizados =
    valesSincronizados + movimientosSincronizados;

  async function sincronizar() {
    setMensaje("");
    setError("");

    if (totalPendientes === 0) {
      setMensaje(
        "No hay registros por enviar a la central."
      );
      return;
    }

    try {
      setSincronizando(true);

      const respuesta = await fetch(
        "/api/sincronizacion",
        {
          method: "POST",
        }
      );

      const resultado = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(
          resultado.detalle
            ? `${resultado.error} ${resultado.detalle}`
            : resultado.error ??
              "No fue posible enviar los registros a la central."
        );
      }

      const valesProcesados =
        resultado.vales_procesados ?? 0;

      const movimientosProcesados =
        resultado.movimientos_procesados ?? 0;

      if (resultado.estado === "SIN_CONEXION") {
        throw new Error(
          "Sin conexión con la central. Los registros siguen guardados en este equipo y se enviarán en el próximo intento."
        );
      }

      if (resultado.estado === "RECHAZADO") {
        throw new Error(
          `${resultado.mensaje}${resultado.detalle_error && resultado.detalle_error !== "Ver registro del servidor." ? ` Detalle: ${resultado.detalle_error}` : ""}`
        );
      }

      let texto =
        (resultado.estado === "PARCIAL"
          ? `Envío parcial (${resultado.registros_con_error} registro(s) quedaron pendientes). `
          : `Envío a la central completado. `) +
        `${valesProcesados} vale(s) y ` +
        `${movimientosProcesados} movimiento(s) procesado(s).`;

      if (
        resultado.pipeline?.estado === "ERROR"
      ) {
        texto +=
          " Los registros llegaron a la central, pero los indicadores todavía no se pudieron actualizar.";
      }

      setMensaje(texto);

      await cargarDatos();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Error al enviar los registros a la central."
      );
    } finally {
      setSincronizando(false);
    }
  }

  async function despacharVale(vale: Vale) {
    setMensaje("");
    setError("");

    const confirmado = window.confirm(
      `¿Confirmas el despacho del vale ${vale.numero_vale}?\n\n` +
        `Labor: ${vale.labor}\n` +
        `Supervisor: ${vale.supervisor || "Sin supervisor"}\n\n` +
        `Esta acción descontará automáticamente del inventario los productos y lotes registrados en el vale.`
    );

    if (!confirmado) {
      return;
    }

    try {
      setDespachandoId(vale.id);

      const respuesta = await fetch(
        "/api/despachos",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          // El responsable del despacho lo fija el servidor: es la persona de la sesión.
          body: JSON.stringify({ vale_id: vale.id }),
        }
      );

      const resultado = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(
          resultado.detalle
            ? `${resultado.error} ${resultado.detalle}`
            : resultado.error ??
              "No fue posible realizar el despacho."
        );
      }

      setMensaje(
        `Vale ${vale.numero_vale} despachado correctamente. ` +
          `${resultado.productos_despachados ?? 0} producto(s) descontado(s) del inventario.`
      );

      await cargarDatos();
    } catch (e) {
      setError(
mensajeDeError(e, "el despacho", "Error realizando el despacho.")
      );
    } finally {
      setDespachandoId(null);
    }
  }

  /*
   * Anular (vale pendiente, con motivo) o cerrar (vale despachado, sin más
   * devoluciones). Ambas piden confirmación; el servidor valida permiso,
   * dueño del vale y estado.
   */
  async function cambiarEstado(vale: Vale, accion: "ANULAR" | "CERRAR") {
    setMensaje("");
    setError("");
    let motivo = "";
    if (accion === "ANULAR") {
      const respuesta = window.prompt(
        `Anular el vale ${vale.numero_vale}.\n\nEl vale no se borra: queda como ANULADO en el historial y en la auditoría.\nIndica el motivo:`
      );
      if (respuesta === null) return;
      motivo = respuesta.trim();
      if (motivo.length < 5) {
        setError("Indica el motivo de la anulación (al menos 5 caracteres).");
        return;
      }
    } else if (
      !window.confirm(
        `¿Cerrar el vale ${vale.numero_vale}?\n\nDespués de cerrarlo no se podrán registrar devoluciones asociadas a este vale.`
      )
    ) {
      return;
    }
    try {
      setCambiandoId(vale.id);
      const respuesta = await fetch("/api/vales/estado", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vale_id: vale.id, accion, motivo }),
      });
      const resultado = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok) throw new Error(resultado.error ?? "No fue posible cambiar el estado del vale.");
      setMensaje(resultado.mensaje);
      await cargarDatos();
    } catch (e) {
      setError(mensajeDeError(e, "el cambio de estado del vale", "No fue posible cambiar el estado del vale."));
    } finally {
      setCambiandoId(null);
    }
  }

  function badgeEstado(vale: Vale) {
    if (vale.estado === "CERRADO") {
      return (
        <span className="badge badge-ok">
          <Lock size={13} />
          Cerrado
        </span>
      );
    }

    if (vale.estado === "ANULADO") {
      return (
        <span className="badge badge-neutral">
          <Ban size={13} />
          Anulado
        </span>
      );
    }

    if (vale.estado === "DESPACHADO") {
      return (
        <span className="badge badge-info">
          <Truck size={13} />
          Despachado
        </span>
      );
    }

    return (
      <span className="badge badge-warn">
        <CircleAlert size={13} />
        Pendiente
      </span>
    );
  }

  return (
    <main className="page">
      <header className="page-head">

          <div>
            <h1 className="page-title">
              Control de vales
            </h1>

            <p className="page-subtitle">
              Registro, despacho y envío de vales a la central
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">

            <button
              type="button"
              onClick={cargarDatos}
              disabled={cargando}
              className="btn btn-secondary"
            >
              <RefreshCw
                size={16}
                className={
                  cargando ? "animate-spin" : ""
                }
              />

              Actualizar
            </button>

            {puedeCrear && (
              <Link
                href="/vales"
                className="btn btn-primary"
              >
                <Plus size={16} />
                Nuevo vale
              </Link>
            )}

          </div>
        </header>

      <div className="space-y-6">

        {/* RESUMEN */}

        <section aria-label="Resumen" className="metric-grid grid-cols-2 lg:grid-cols-4">

          <Tarjeta
            titulo="Vales registrados"
            valor={String(vales.length)}
          />

          <Tarjeta
            titulo="Vales por enviar"
            valor={String(valesPendientes)}
          />

          <Tarjeta
            titulo="Movimientos por enviar"
            valor={String(movimientosPendientes)}
          />

          <Tarjeta
            titulo="Registros enviados"
            valor={String(totalSincronizados)}
          />

        </section>

        {/* SINCRONIZACION */}

        <section className="panel">

          <div className="flex flex-col gap-4 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">

            <div className="flex items-start gap-4">

              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                  totalPendientes > 0
                    ? "bg-warn-soft text-warn"
                    : "bg-ok-soft text-ok"
                }`}
              >
                {totalPendientes > 0 ? (
                  <CircleAlert size={19} />
                ) : (
                  <CheckCircle2 size={19} />
                )}
              </div>

              <div>
                <h2 className="panel-title">
                  Envío a la central
                </h2>

                {totalPendientes > 0 ? (
                  <>
                    <p className="panel-subtitle">
                      Existen{" "}
                      <span className="font-medium text-warn">
                        {totalPendientes}
                      </span>{" "}
                      registros pendientes.
                    </p>

                    <p className="mt-2 text-xs text-muted">
                      {valesPendientes} vale(s) ·{" "}
                      {movimientosPendientes} movimiento(s)
                    </p>
                  </>
                ) : (
                  <p className="panel-subtitle">
                    Todos los registros ya están en la central.
                  </p>
                )}
              </div>

            </div>

            <button
              type="button"
              onClick={sincronizar}
              disabled={
                sincronizando ||
                totalPendientes === 0
              }
              className="btn btn-primary min-w-52 justify-center"
            >
              <RotateCw
                size={17}
                className={
                  sincronizando
                    ? "animate-spin"
                    : ""
                }
              />

              {sincronizando
                ? "Enviando…"
                : totalPendientes > 0
                ? `Enviar a la central (${totalPendientes})`
                : "Todo enviado"}
            </button>

          </div>

        </section>

        {/* MENSAJES */}

        {mensaje && (
          <div className="notice notice-ok">
            <CheckCircle2
              size={18}
              className="mt-0.5 shrink-0"
            />

            <p>{mensaje}</p>
          </div>
        )}

        {error && (
          <div className="notice notice-danger">
            <CircleAlert
              size={18}
              className="mt-0.5 shrink-0"
            />

            <p>{error}</p>
          </div>
        )}

        {/* TABLA */}

        <section className="panel overflow-hidden">

          <div className="panel-head">
            <div>
            <h2 className="panel-title">
              Vales registrados
            </h2>

            <p className="panel-subtitle">
              Los vales pendientes pueden ser despachados
              directamente desde esta pantalla.
            </p>
            </div>

            <div className="flex w-full max-w-lg gap-2">
              <select
                value={filtroEstado}
                onChange={(e) => setFiltroEstado(e.target.value)}
                aria-label="Filtrar por estado"
                className="field h-9 w-48 shrink-0"
              >
                <option value="">Todos los estados</option>
                <option value="PENDIENTE">Pendientes</option>
                <option value="DESPACHADO">Despachados</option>
                <option value="CERRADO">Cerrados</option>
                <option value="ANULADO">Anulados</option>
              </select>
              <input
                value={buscar}
                onChange={(e) => setBuscar(e.target.value)}
                placeholder="Filtrar por número, labor o supervisor"
                aria-label="Filtrar vales"
                className="field h-9 w-full"
              />
            </div>
          </div>

          <div className="overflow-x-auto">

            <table className="table">

              <thead>

                <tr>
                  <th>
                    Vale
                  </th>

                  <th>
                    Fecha
                  </th>

                  <th>
                    Labor
                  </th>

                  <th>
                    Turno
                  </th>

                  <th>
                    Supervisor
                  </th>

                  <th>
                    Estado
                  </th>

                  <th>
                    Envío
                  </th>

                  <th className="text-right">
                    Acciones
                  </th>
                </tr>

              </thead>

              <tbody>

                {cargando ? (

                  <tr>
                    <td
                      colSpan={8}
                      className="table-empty"
                    >
                      Cargando vales...
                    </td>
                  </tr>

                ) : valesFiltrados.length === 0 ? (

                  <tr>
                    <td
                      colSpan={8}
                      className="table-empty"
                    >
                      {vales.length === 0 ? "No existen vales registrados." : "Ningún vale coincide con el filtro."}
                    </td>
                  </tr>

                ) : (

                  valesFiltrados.map((vale) => {

                    const despachado =
                      vale.estado === "DESPACHADO";

                    const despachando =
                      despachandoId === vale.id;

                    const pendiente = vale.estado === "PENDIENTE";
                    const puedeAnularEste =
                      puedeAnular &&
                      pendiente &&
                      (sesion?.rol === "SUPERVISOR" || vale.solicitante_id === sesion?.id);
                    const cambiando = cambiandoId === vale.id;

                    return (
                      <tr
                        key={vale.registro_uuid}
                      >

                        <td className="code font-medium">
                          {vale.numero_vale}
                        </td>

                        <td className="tnum whitespace-nowrap">
                          {vale.fecha_vale}
                        </td>

                        <td>
                          {vale.labor}
                        </td>

                        <td>
                          {TURNOS[vale.turno] ?? vale.turno}
                        </td>

                        <td>
                          {vale.supervisor || "-"}
                        </td>

                        <td>
                          {badgeEstado(vale)}
                        </td>

                        <td>

                          {Number(
                            vale.sincronizado
                          ) === 1 ? (

                            <span className="badge badge-ok">
                              <CheckCircle2 size={13} />
                              Enviado
                            </span>

                          ) : (

                            <span className="badge badge-warn">
                              <CircleAlert size={13} />
                              Pendiente
                            </span>

                          )}

                        </td>

                        <td className="text-right">
                          <div className="flex justify-end gap-2">
                            {pendiente && puedeDespachar && (
                              <button
                                type="button"
                                onClick={() => despacharVale(vale)}
                                disabled={despachando || cambiando}
                                className="btn btn-secondary btn-sm"
                              >
                                <Truck size={14} />
                                {despachando ? "Despachando..." : "Despachar"}
                              </button>
                            )}
                            {despachado && puedeDespachar && (
                              <button
                                type="button"
                                onClick={() => cambiarEstado(vale, "CERRAR")}
                                disabled={cambiando}
                                className="btn btn-secondary btn-sm"
                              >
                                <Lock size={14} />
                                {cambiando ? "Cerrando..." : "Cerrar"}
                              </button>
                            )}
                            {puedeAnularEste && (
                              <button
                                type="button"
                                onClick={() => cambiarEstado(vale, "ANULAR")}
                                disabled={cambiando}
                                className="btn btn-ghost btn-sm"
                              >
                                <Ban size={14} />
                                {cambiando ? "Anulando..." : "Anular"}
                              </button>
                            )}
                            {pendiente && !puedeDespachar && !puedeAnularEste && (
                              <span className="text-xs text-faint">Espera despacho del polvorín</span>
                            )}
                            {!pendiente && !(despachado && puedeDespachar) && (
                              <span className="text-xs text-faint">Sin acciones</span>
                            )}
                          </div>
                        </td>

                      </tr>
                    );
                  })

                )}

              </tbody>

            </table>

          </div>

        </section>

      </div>

    </main>
  );
}

function Tarjeta({
  titulo,
  valor,
}: {
  titulo: string;
  valor: string;
}) {
  return (
    <div className="metric">
      <p className="metric-label">
        {titulo}
      </p>

      <p className="metric-value">
        {valor}
      </p>
    </div>
  );
}