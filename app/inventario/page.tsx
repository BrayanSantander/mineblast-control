"use client";

import { fechaLocalISO, marcaLocal } from "@/lib/fechas";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Boxes,
  CircleAlert,
  PackagePlus,
  RefreshCw,
  Save,
} from "lucide-react";

import { useSesion } from "@/components/SesionContext";
import { mensajeDeError } from "@/lib/cola-offline";
import { EXPLOSIVOS, unidadDe } from "@/lib/catalogo";

type Inventario = {
  id: number;
  explosivo: string;
  lote: string | null;
  unidad: string | null;
  stock_actual: number;
  actualizado_en: string;
};

type Movimiento = {
  id: number;
  registro_uuid: string;
  fecha: string;
  tipo_movimiento: string;
  explosivo: string;
  cantidad: number;
  unidad: string | null;
  lote: string | null;
  vale_id: number | null;
  numero_vale?: string | null;
  labor?: string | null;
  nivel?: string | null;
  observacion: string | null;
  proveedor: string | null;
  documento_referencia: string | null;
  responsable: string | null;
  sincronizado: number;
  creado_en: string;
};


const hoy = fechaLocalISO();

/*
 * Movimientos que se registran a mano (D20). El despacho sale del vale
 * (Despachos) y los ajustes, de una conciliación autorizada (Conciliación).
 */
const PERMISO_MOVIMIENTO: Record<string, string> = {
  REABASTECIMIENTO: "REABASTECER",
  DEVOLUCION: "REGISTRAR_DEVOLUCION",
};

const NOMBRE_MOVIMIENTO: Record<string, string> = {
  REABASTECIMIENTO: "Reabastecimiento",
  DESPACHO: "Despacho",
  DEVOLUCION: "Devolución",
  AJUSTE_ENTRADA: "Ajuste de entrada",
  AJUSTE_SALIDA: "Ajuste de salida",
};

export default function InventarioPage() {
  const sesion = useSesion();
  const tiposPermitidos = Object.keys(PERMISO_MOVIMIENTO).filter((tipo) =>
    sesion?.permisos.includes(PERMISO_MOVIMIENTO[tipo])
  );
  const puedeRegistrar = tiposPermitidos.length > 0;

  const [inventario, setInventario] = useState<Inventario[]>([]);
  const [movimientos, setMovimientos] = useState<Movimiento[]>([]);
  const [filtroMov, setFiltroMov] = useState({ tipo: "", texto: "", desde: "", hasta: "" });
  const movimientosFiltrados = useMemo(() => {
    const t = filtroMov.texto.trim().toUpperCase();
    return movimientos.filter(
      (m) =>
        (!filtroMov.tipo || m.tipo_movimiento === filtroMov.tipo) &&
        (!filtroMov.desde || m.fecha >= filtroMov.desde) &&
        (!filtroMov.hasta || m.fecha <= filtroMov.hasta) &&
        (!t || `${m.explosivo} ${m.lote ?? ""} ${m.numero_vale ?? ""} ${m.labor ?? ""}`.toUpperCase().includes(t))
    );
  }, [movimientos, filtroMov]);

  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);

  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");

  const [form, setForm] = useState({
    fecha: hoy,
    tipo_movimiento: "REABASTECIMIENTO",
    explosivo: "",
    cantidad: "",
    unidad: "KG",
    lote: "",
    numero_vale: "",
    proveedor: "",
    documento_referencia: "",
    responsable: "",
    observacion: "",
  });

  async function cargarDatos() {
    try {
      setCargando(true);
      setError("");

      const [respuestaInventario, respuestaMovimientos] =
        await Promise.all([
          fetch("/api/inventario", {
            cache: "no-store",
          }),
          fetch("/api/movimientos", {
            cache: "no-store",
          }),
        ]);

      const datosInventario =
        await respuestaInventario.json();

      const datosMovimientos =
        await respuestaMovimientos.json();

      if (!respuestaInventario.ok) {
        throw new Error(
          datosInventario.error ??
            "No fue posible cargar el inventario."
        );
      }

      if (!respuestaMovimientos.ok) {
        throw new Error(
          datosMovimientos.error ??
            "No fue posible cargar los movimientos."
        );
      }

      setInventario(datosInventario.datos ?? []);
      setMovimientos(datosMovimientos.datos ?? []);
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

  /* Si el tipo seleccionado no está permitido para el perfil, usar el primero que sí lo esté. */
  useEffect(() => {
    if (tiposPermitidos.length > 0 && !tiposPermitidos.includes(form.tipo_movimiento)) {
      setForm((actual) => ({ ...actual, tipo_movimiento: tiposPermitidos[0] }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiposPermitidos.join(","), form.tipo_movimiento]);

  useEffect(() => {
    cargarDatos();
  }, []);

  const totalProductosConStock = useMemo(() => {
    return inventario.filter(
      (fila) => Number(fila.stock_actual) > 0
    ).length;
  }, [inventario]);

  const totalLotes = inventario.length;

  const movimientosPendientes = useMemo(() => {
    return movimientos.filter(
      (movimiento) =>
        Number(movimiento.sincronizado) === 0
    ).length;
  }, [movimientos]);

  function actualizarCampo(
    campo: keyof typeof form,
    valor: string
  ) {
    setForm((anterior) => ({
      ...anterior,
      [campo]: valor,
      // La unidad la fija el catálogo del explosivo.
      ...(campo === "explosivo" && unidadDe(valor) ? { unidad: unidadDe(valor) as string } : {}),
    }));
  }

  function limpiarFormulario() {
    setForm({
      fecha: hoy,
      tipo_movimiento: "REABASTECIMIENTO",
      explosivo: "",
      cantidad: "",
      unidad: "KG",
      lote: "",
      numero_vale: "",
      proveedor: "",
      documento_referencia: "",
      responsable: "",
      observacion: "",
    });
  }

  async function registrarMovimiento(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    setMensaje("");
    setError("");

    if (!form.explosivo) {
      setError("Debes seleccionar un explosivo.");
      return;
    }

    if (!form.lote.trim()) {
      setError(
        "Debes indicar el lote para mantener la trazabilidad."
      );
      return;
    }

    if (form.tipo_movimiento === "DEVOLUCION" && !form.numero_vale.trim()) {
      setError("Para una devolución indica el número del vale despachado.");
      return;
    }

    if (Number(form.cantidad) <= 0) {
      setError(
        "La cantidad debe ser mayor a cero."
      );
      return;
    }

    try {
      setGuardando(true);

      const respuesta = await fetch(
        "/api/movimientos",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            ...form,
            cantidad: Number(form.cantidad),
            numero_vale: form.tipo_movimiento === "DEVOLUCION" ? form.numero_vale.trim() : undefined,
          }),
        }
      );

      const resultado = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(
          resultado.detalle
            ? `${resultado.error} ${resultado.detalle}`
            : resultado.error ??
              "No fue posible registrar el movimiento."
        );
      }

      setMensaje(
        `Movimiento registrado correctamente. Stock actual: ${resultado.stock_actual}.`
      );

      limpiarFormulario();

      await cargarDatos();
    } catch (e) {
      setError(
mensajeDeError(e, "el movimiento", "Error registrando el movimiento.")
      );
    } finally {
      setGuardando(false);
    }
  }

  function formatoNumero(valor: number) {
    return new Intl.NumberFormat("es-CL", {
      maximumFractionDigits: 2,
    }).format(valor);
  }

  function etiquetaMovimiento(tipo: string) {
    switch (tipo) {
      case "REABASTECIMIENTO":
        return "Reabastecimiento";

      case "DESPACHO":
        return "Despacho";

      case "DEVOLUCION":
        return "Devolución";

      case "AJUSTE_ENTRADA":
        return "Ajuste +";

      case "AJUSTE_SALIDA":
        return "Ajuste -";

      case "ENTRADA":
        return "Entrada antigua";

      case "SALIDA":
        return "Salida antigua";

      default:
        return tipo;
    }
  }

  function esMovimientoEntrada(tipo: string) {
    return [
      "REABASTECIMIENTO",
      "DEVOLUCION",
      "AJUSTE_ENTRADA",
      "ENTRADA",
    ].includes(tipo);
  }

  return (
    <main className="page">
      <header className="page-head">
          <div>
            <h1 className="page-title">
              Inventario de explosivos
            </h1>

            <p className="page-subtitle">
              Control de existencias, lotes y movimientos
            </p>
          </div>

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
        </header>

      <div className="space-y-6">

        {/* RESUMEN */}

        <section aria-label="Resumen" className="metric-grid grid-cols-1 sm:grid-cols-3">
          <TarjetaResumen
            titulo="Productos con stock"
            valor={String(totalProductosConStock)}
            icono={<Boxes size={20} />}
          />

          <TarjetaResumen
            titulo="Lotes registrados"
            valor={String(totalLotes)}
            icono={<PackagePlus size={20} />}
          />

          <TarjetaResumen
            titulo="Movimientos por enviar"
            valor={String(movimientosPendientes)}
            icono={<CircleAlert size={20} />}
          />
        </section>

        {/* FORMULARIO (solo perfiles que registran movimientos) */}

        {puedeRegistrar && (
        <section className="panel">
          <div className="panel-head">
            <div>
            <h2 className="panel-title">
              Registrar movimiento
            </h2>

            <p className="panel-subtitle">
              Registra ingresos de lotes y devoluciones de vales. El despacho
              se hace desde el vale y los ajustes, desde una conciliación.
            </p>
            </div>
          </div>

          <form
            onSubmit={registrarMovimiento}
            className="p-5"
          >
            <div className="grid gap-x-5 gap-y-4 md:grid-cols-2 lg:grid-cols-4">

              <Campo label="Fecha">
                <input
                  type="date"
                  value={form.fecha}
                  onChange={(e) =>
                    actualizarCampo(
                      "fecha",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  required
                />
              </Campo>

              <Campo label="Tipo de movimiento">
                <select
                  value={form.tipo_movimiento}
                  onChange={(e) =>
                    actualizarCampo(
                      "tipo_movimiento",
                      e.target.value
                    )
                  }
                  className="mine-input"
                >
                  {tiposPermitidos.map((tipo) => (
                    <option key={tipo} value={tipo}>
                      {NOMBRE_MOVIMIENTO[tipo]}
                    </option>
                  ))}
                </select>
              </Campo>

              <Campo label="Explosivo">
                <select
                  value={form.explosivo}
                  onChange={(e) =>
                    actualizarCampo(
                      "explosivo",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  required
                >
                  <option value="">
                    Seleccionar explosivo
                  </option>

                  {EXPLOSIVOS.map((producto) => (
                    <option
                      key={producto}
                      value={producto}
                    >
                      {producto}
                    </option>
                  ))}
                </select>
              </Campo>

              <Campo label="Cantidad">
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={form.cantidad}
                  onChange={(e) =>
                    actualizarCampo(
                      "cantidad",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  placeholder="0"
                  required
                />
              </Campo>

              <Campo label="Unidad">
                <select
                  value={form.unidad}
                  onChange={(e) =>
                    actualizarCampo(
                      "unidad",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  disabled={Boolean(unidadDe(form.explosivo))}
                  title="La unidad la define el catálogo del explosivo"
                >
                  <option value="KG">
                    Kilogramos
                  </option>

                  <option value="UN">
                    Unidades
                  </option>

                  <option value="M">
                    Metros
                  </option>
                </select>
              </Campo>

              <Campo label="Lote">
                <input
                  value={form.lote}
                  onChange={(e) =>
                    actualizarCampo(
                      "lote",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  placeholder="Ej: AMX-2026-084"
                  required
                />
              </Campo>

              {form.tipo_movimiento === "DEVOLUCION" && (
                <Campo label="N° de vale despachado">
                  <input
                    value={form.numero_vale}
                    onChange={(e) =>
                      actualizarCampo(
                        "numero_vale",
                        e.target.value
                      )
                    }
                    className="mine-input"
                    placeholder="Ej: V-2026-0142"
                    required
                  />
                </Campo>
              )}

              <Campo label="Proveedor / procedencia">
                <input
                  value={form.proveedor}
                  onChange={(e) =>
                    actualizarCampo(
                      "proveedor",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  placeholder="Ej: Bodega central"
                />
              </Campo>

              <Campo label="Documento / guía">
                <input
                  value={form.documento_referencia}
                  onChange={(e) =>
                    actualizarCampo(
                      "documento_referencia",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  placeholder="Ej: Guía 45821"
                />
              </Campo>

              <Campo label="Responsable (persona de la sesión)">
                <input
                  value={sesion?.nombre ?? ""}
                  readOnly
                  aria-readonly="true"
                  className="mine-input opacity-80"
                  title="El sistema registra como responsable a la persona que inició sesión"
                />
              </Campo>

              <div className="md:col-span-2 lg:col-span-3">
                <Campo label="Observación">
                  <input
                    value={form.observacion}
                    onChange={(e) =>
                      actualizarCampo(
                        "observacion",
                        e.target.value
                      )
                    }
                    className="mine-input"
                    placeholder="Observación opcional"
                  />
                </Campo>
              </div>
            </div>

            {mensaje && (
              <div className="notice notice-ok mt-5">
                {mensaje}
              </div>
            )}

            {error && (
              <div className="notice notice-danger mt-5">
                {error}
              </div>
            )}

            <div className="mt-6 flex justify-end border-t border-line pt-5">
              <button
                type="submit"
                disabled={guardando}
                className="btn btn-primary min-w-52 justify-center"
              >
                <Save size={17} />

                {guardando
                  ? "Registrando..."
                  : "Registrar movimiento"}
              </button>
            </div>
          </form>
        </section>
        )}

        {/* STOCK */}

        <section className="panel overflow-hidden">
          <div className="panel-head">
            <div>
            <h2 className="panel-title">
              Stock actual
            </h2>

            <p className="panel-subtitle">
              Existencias disponibles por explosivo y lote.
            </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>
                    Explosivo
                  </th>

                  <th>
                    Lote
                  </th>

                  <th className="num">
                    Stock
                  </th>

                  <th>
                    Unidad
                  </th>

                  <th>
                    Actualización
                  </th>
                </tr>
              </thead>

              <tbody>
                {inventario.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="table-empty"
                    >
                      No existen productos en inventario.
                    </td>
                  </tr>
                ) : (
                  inventario.map((fila) => (
                    <tr
                      key={fila.id}
                    >
                      <td className="font-medium">
                        {fila.explosivo}
                      </td>

                      <td className="code">
                        {fila.lote || "Sin lote"}
                      </td>

                      <td className="num">
                        <span
                          className={
                            Number(
                              fila.stock_actual
                            ) <= 0
                              ? "font-semibold text-danger"
                              : "font-semibold text-ink"
                          }
                        >
                          {formatoNumero(
                            Number(
                              fila.stock_actual
                            )
                          )}
                        </span>
                      </td>

                      <td className="text-muted">
                        {fila.unidad || "-"}
                      </td>

                      <td className="tnum whitespace-nowrap text-muted">
                        {marcaLocal(fila.actualizado_en)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* HISTORIAL */}

        <section className="panel overflow-hidden">
          <div className="panel-head">

            <div>
              <h2 className="panel-title">
                Historial de movimientos
              </h2>

              <p className="panel-subtitle">
                Kárdex: qué explosivo, de qué lote, quién lo registró, cuándo y a qué vale y labor quedó asociado.
              </p>
            </div>
          </div>

            <div className="grid gap-2 border-b border-line px-5 py-3 sm:grid-cols-2 lg:grid-cols-4" role="search" aria-label="Filtros del kárdex">
              <select
                aria-label="Filtrar por tipo de movimiento"
                className="field h-9"
                value={filtroMov.tipo}
                onChange={(e) => setFiltroMov((f) => ({ ...f, tipo: e.target.value }))}
              >
                <option value="">Todos los tipos</option>
                <option value="REABASTECIMIENTO">Reabastecimiento</option>
                <option value="DESPACHO">Despacho</option>
                <option value="DEVOLUCION">Devolución</option>
                <option value="AJUSTE_ENTRADA">Ajuste de entrada</option>
                <option value="AJUSTE_SALIDA">Ajuste de salida</option>
              </select>
              <input
                aria-label="Filtrar por explosivo, lote, vale o labor"
                placeholder="Explosivo, lote, vale o labor"
                className="field h-9"
                value={filtroMov.texto}
                onChange={(e) => setFiltroMov((f) => ({ ...f, texto: e.target.value }))}
              />
              <input type="date" aria-label="Desde" className="field h-9" value={filtroMov.desde}
                onChange={(e) => setFiltroMov((f) => ({ ...f, desde: e.target.value }))} />
              <input type="date" aria-label="Hasta" className="field h-9" value={filtroMov.hasta}
                onChange={(e) => setFiltroMov((f) => ({ ...f, hasta: e.target.value }))} />
          </div>

          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>
                    Fecha
                  </th>

                  <th>
                    Movimiento
                  </th>

                  <th>
                    Explosivo
                  </th>

                  <th>
                    Lote
                  </th>

                  <th>
                    Labor
                  </th>

                  <th className="num">
                    Cantidad
                  </th>

                  <th>
                    Responsable
                  </th>

                  <th>
                    Documento
                  </th>

                  <th>
                    Estado
                  </th>
                </tr>
              </thead>

              <tbody>
                {movimientosFiltrados.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="table-empty"
                    >
                      {movimientos.length === 0 ? "No existen movimientos registrados." : "Ningún movimiento coincide con el filtro."}
                    </td>
                  </tr>
                ) : (
                  movimientosFiltrados
                    .slice(0, 200)
                    .map((movimiento) => (
                      <tr
                        key={
                          movimiento.registro_uuid
                        }
                      >
                        <td className="tnum whitespace-nowrap">
                          {movimiento.fecha}
                        </td>

                        <td>
                          <div className="flex items-center gap-2">
                            {esMovimientoEntrada(
                              movimiento.tipo_movimiento
                            ) ? (
                              <ArrowUpCircle
                                size={16}
                                className="text-ok"
                              />
                            ) : (
                              <ArrowDownCircle
                                size={16}
                                className="text-danger"
                              />
                            )}

                            {etiquetaMovimiento(
                              movimiento.tipo_movimiento
                            )}
                          </div>
                        </td>

                        <td className="font-medium">
                          {movimiento.explosivo}
                        </td>

                        <td className="code">
                          {movimiento.lote ||
                            "Sin lote"}
                        </td>

                        <td className="text-muted">
                          {movimiento.labor
                            ? `${movimiento.labor}${movimiento.nivel ? ` · ${movimiento.nivel}` : ""}`
                            : "-"}
                        </td>

                        <td className="num whitespace-nowrap">
                          {formatoNumero(
                            Number(
                              movimiento.cantidad
                            )
                          )}{" "}
                          {movimiento.unidad ?? ""}
                        </td>

                        <td className="text-muted">
                          {movimiento.responsable ||
                            "-"}
                        </td>

                        <td className="text-muted">
                          {movimiento.documento_referencia ||
                            "-"}
                        </td>

                        <td>
                          {Number(
                            movimiento.sincronizado
                          ) === 1 ? (
                            <span className="badge badge-ok">
                              Enviado
                            </span>
                          ) : (
                            <span className="badge badge-warn">
                              Pendiente
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}

function Campo({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="field-label">
        {label}
      </span>

      {children}
    </label>
  );
}

function TarjetaResumen({
  titulo,
  valor,
  icono,
}: {
  titulo: string;
  valor: string;
  icono: React.ReactNode;
}) {
  return (
    <div className="metric">
      <div className="flex items-center justify-between gap-3">
        <p className="metric-label">
          {titulo}
        </p>
        <span aria-hidden="true" className="text-faint">
          {icono}
        </span>
      </div>
      <p className="metric-value">
        {valor}
      </p>
    </div>
  );
}