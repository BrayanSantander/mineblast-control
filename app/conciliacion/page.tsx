"use client";

import { fechaLocalISO } from "@/lib/fechas";
import { useMemo, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  RefreshCw,
  Scale,
  Save,
  Wrench,
} from "lucide-react";

import { usePermiso, useSesion } from "@/components/SesionContext";
import { mensajeDeError } from "@/lib/cola-offline";
import { useAlMontar } from "@/lib/al-montar";

type Inventario = {
  id: number;
  explosivo: string;
  lote: string | null;
  unidad: string | null;
  stock_actual: number;
  actualizado_en: string;
};

type Conciliacion = {
  id: number;
  registro_uuid: string;
  fecha: string;
  explosivo: string;
  lote: string;
  unidad: string | null;
  stock_sistema: number;
  stock_fisico: number;
  diferencia: number;
  responsable: string | null;
  responsable_id?: string | null;
  observacion: string | null;
  estado: string;
  ajuste_generado: number;
  sincronizado: number;
  creado_en: string;
};

const hoy = fechaLocalISO();

export default function ConciliacionPage() {
  const puedeAjustar = usePermiso("GENERAR_AJUSTE");
  const puedeConciliar = usePermiso("REGISTRAR_CONCILIACION");
  const sesion = useSesion();

  const [inventario, setInventario] = useState<Inventario[]>([]);
  const [conciliaciones, setConciliaciones] = useState<Conciliacion[]>([]);

  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);

  const [ajustandoId, setAjustandoId] =
    useState<number | null>(null);

  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");

  const [form, setForm] = useState({
    fecha: hoy,
    inventario_id: "",
    stock_fisico: "",
    responsable: "",
    observacion: "",
  });

  async function cargarDatos() {
    try {
      setCargando(true);
      setError("");

      const [respuestaInventario, respuestaConciliacion] =
        await Promise.all([
          fetch("/api/inventario", {
            cache: "no-store",
          }),
          fetch("/api/conciliacion", {
            cache: "no-store",
          }),
        ]);

      const datosInventario =
        await respuestaInventario.json();

      const datosConciliacion =
        await respuestaConciliacion.json();

      if (!respuestaInventario.ok) {
        throw new Error(
          datosInventario.error ??
            "No fue posible cargar el inventario."
        );
      }

      if (!respuestaConciliacion.ok) {
        throw new Error(
          datosConciliacion.error ??
            "No fue posible cargar las conciliaciones."
        );
      }

      setInventario(datosInventario.datos ?? []);
      setConciliaciones(datosConciliacion.datos ?? []);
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

  const itemSeleccionado = useMemo(() => {
    return inventario.find(
      (item) =>
        String(item.id) === form.inventario_id
    );
  }, [inventario, form.inventario_id]);

  const diferenciaCalculada = useMemo(() => {
    if (
      !itemSeleccionado ||
      form.stock_fisico === ""
    ) {
      return null;
    }

    const fisico = Number(form.stock_fisico);

    if (!Number.isFinite(fisico)) {
      return null;
    }

    return (
      fisico -
      Number(itemSeleccionado.stock_actual)
    );
  }, [itemSeleccionado, form.stock_fisico]);

  function actualizarCampo(
    campo: keyof typeof form,
    valor: string
  ) {
    setForm((anterior) => ({
      ...anterior,
      [campo]: valor,
    }));
  }

  async function registrarConciliacion(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    setMensaje("");
    setError("");

    if (!itemSeleccionado) {
      setError(
        "Debes seleccionar un producto y lote."
      );
      return;
    }

    const stockFisico = Number(form.stock_fisico);

    if (
      !Number.isFinite(stockFisico) ||
      stockFisico < 0
    ) {
      setError(
        "El stock físico debe ser igual o mayor a cero."
      );
      return;
    }

    try {
      setGuardando(true);

      const respuesta = await fetch(
        "/api/conciliacion",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            fecha: form.fecha,
            explosivo:
              itemSeleccionado.explosivo,
            lote:
              itemSeleccionado.lote,
            stock_fisico:
              stockFisico,
            responsable:
              form.responsable.trim(),
            observacion:
              form.observacion.trim(),
          }),
        }
      );

      const resultado = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(
          resultado.detalle
            ? `${resultado.error} ${resultado.detalle}`
            : resultado.error ??
              "No fue posible registrar la conciliación."
        );
      }

      setMensaje(
        resultado.estado === "CONCILIADO"
          ? "Conciliación registrada. No existen diferencias."
          : `Conciliación registrada con diferencia de ${resultado.diferencia}.`
      );

      setForm({
        fecha: hoy,
        inventario_id: "",
        stock_fisico: "",
        responsable: "",
        observacion: "",
      });

      await cargarDatos();
    } catch (e) {
      setError(
mensajeDeError(e, "la conciliación", "Error registrando la conciliación.")
      );
    } finally {
      setGuardando(false);
    }
  }

  async function generarAjuste(
    conciliacion: Conciliacion
  ) {
    setMensaje("");
    setError("");

    const confirmado = window.confirm(
      `¿Generar ajuste para ${conciliacion.explosivo}, lote ${conciliacion.lote}?\n\n` +
        `Stock sistema: ${conciliacion.stock_sistema} ${conciliacion.unidad ?? ""}\n` +
        `Stock físico: ${conciliacion.stock_fisico} ${conciliacion.unidad ?? ""}\n` +
        `Diferencia: ${conciliacion.diferencia} ${conciliacion.unidad ?? ""}\n\n` +
        `El inventario quedará ajustado al stock físico contado.`
    );

    if (!confirmado) {
      return;
    }

    try {
      setAjustandoId(conciliacion.id);

      const respuesta = await fetch(
        "/api/conciliacion/ajustar",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          // Quien autoriza lo fija el servidor (persona de la sesión).
          body: JSON.stringify({ conciliacion_id: conciliacion.id }),
        }
      );

      const resultado = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(
          resultado.detalle
            ? `${resultado.error} ${resultado.detalle}`
            : resultado.error ??
              "No fue posible generar el ajuste."
        );
      }

      setMensaje(
        `Ajuste generado correctamente. ` +
          `${resultado.tipo_movimiento}: ` +
          `${resultado.cantidad_ajuste} ` +
          `${conciliacion.unidad ?? ""}. ` +
          `Nuevo stock: ${resultado.stock_actual}.`
      );

      await cargarDatos();
    } catch (e) {
      setError(
mensajeDeError(e, "el ajuste", "Error generando el ajuste.")
      );
    } finally {
      setAjustandoId(null);
    }
  }

  function numero(valor: number) {
    return new Intl.NumberFormat("es-CL", {
      maximumFractionDigits: 2,
    }).format(valor);
  }

  return (
    <main className="page">
      <header className="page-head">

          <div>
            <h1 className="page-title">
              Conciliación de inventario
            </h1>

            <p className="page-subtitle">
              Comparación entre stock del sistema y conteo físico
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

        <section className="panel">

          <div className="panel-head">
            <div>
            <h2 className="panel-title">
              Nueva conciliación
            </h2>

            <p className="panel-subtitle">
              Selecciona un lote y registra el conteo físico realizado.
            </p>
            </div>
          </div>

          <form
            onSubmit={registrarConciliacion}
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

              <Campo label="Producto / lote">
                <select
                  value={form.inventario_id}
                  onChange={(e) =>
                    actualizarCampo(
                      "inventario_id",
                      e.target.value
                    )
                  }
                  className="mine-select"
                  required
                >
                  <option value="">
                    Seleccionar producto
                  </option>

                  {inventario.map((item) => (
                    <option
                      key={item.id}
                      value={item.id}
                    >
                      {item.explosivo} · {item.lote || "Sin lote"}
                    </option>
                  ))}
                </select>
              </Campo>

              <Campo label="Stock sistema">
                <input
                  value={
                    itemSeleccionado
                      ? `${numero(
                          Number(
                            itemSeleccionado.stock_actual
                          )
                        )} ${itemSeleccionado.unidad ?? ""}`
                      : ""
                  }
                  readOnly
                  className="mine-input"
                  placeholder="Selecciona un producto"
                />
              </Campo>

              <Campo label="Stock físico">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.stock_fisico}
                  onChange={(e) =>
                    actualizarCampo(
                      "stock_fisico",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  placeholder="Conteo físico"
                  required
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
                    placeholder="Motivo o comentario"
                  />
                </Campo>
              </div>

            </div>

            {diferenciaCalculada !== null && (
              <div
                className={`notice mt-5 items-center ${
                  diferenciaCalculada === 0
                    ? "notice-ok"
                    : "notice-warn"
                }`}
              >
                <Scale size={18} />

                <div>
                  <p className="text-sm font-medium">
                    Diferencia calculada
                  </p>

                  <p className="tnum mt-0.5 text-xl font-semibold">
                    {numero(
                      diferenciaCalculada
                    )}{" "}
                    {itemSeleccionado?.unidad ?? ""}
                  </p>
                </div>
              </div>
            )}

            {mensaje && (
              <div className="notice notice-ok mt-5">
                <CheckCircle2 size={18} />
                {mensaje}
              </div>
            )}

            {error && (
              <div className="notice notice-danger mt-5">
                <CircleAlert size={18} />
                {error}
              </div>
            )}

            <div className="mt-6 flex justify-end border-t border-line pt-5">
              <button
                type="submit"
                disabled={guardando || !puedeConciliar}
                title={puedeConciliar ? undefined : "Tu perfil no registra conciliaciones"}
                className="btn btn-primary min-w-52 justify-center"
              >
                <Save size={17} />

                {guardando
                  ? "Registrando..."
                  : "Registrar conciliación"}
              </button>
            </div>

          </form>

        </section>

        <section className="panel overflow-hidden">

          <div className="panel-head">
            <div>
            <h2 className="panel-title">
              Historial de conciliaciones
            </h2>

            <p className="panel-subtitle">
              Las diferencias pueden transformarse en ajustes controlados.
            </p>
            </div>
          </div>

          <div className="overflow-x-auto">

            <table className="table">

              <thead>
                <tr>
                  <th>
                    Fecha
                  </th>

                  <th>
                    Explosivo
                  </th>

                  <th>
                    Lote
                  </th>

                  <th className="num">
                    Sistema
                  </th>

                  <th className="num">
                    Físico
                  </th>

                  <th className="num">
                    Diferencia
                  </th>

                  <th>
                    Estado
                  </th>

                  <th>
                    Envío
                  </th>

                  <th className="text-right">
                    Acción
                  </th>
                </tr>
              </thead>

              <tbody>

                {conciliaciones.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="table-empty"
                    >
                      No existen conciliaciones registradas.
                    </td>
                  </tr>
                ) : (
                  conciliaciones.map((fila) => {
                    const tieneDiferencia =
                      Number(fila.diferencia) !== 0;

                    const ajustada =
                      Number(
                        fila.ajuste_generado
                      ) === 1 ||
                      fila.estado === "AJUSTADA";

                    const ajustando =
                      ajustandoId === fila.id;

                    return (
                      <tr
                        key={fila.registro_uuid}
                      >

                        <td className="tnum whitespace-nowrap">
                          {fila.fecha}
                        </td>

                        <td className="font-medium">
                          {fila.explosivo}
                        </td>

                        <td className="code">
                          {fila.lote}
                        </td>

                        <td className="num whitespace-nowrap">
                          {numero(
                            Number(
                              fila.stock_sistema
                            )
                          )}{" "}
                          {fila.unidad ?? ""}
                        </td>

                        <td className="num whitespace-nowrap">
                          {numero(
                            Number(
                              fila.stock_fisico
                            )
                          )}{" "}
                          {fila.unidad ?? ""}
                        </td>

                        <td className="num whitespace-nowrap">
                          <span
                            className={
                              Number(
                                fila.diferencia
                              ) === 0
                                ? "text-ink-2"
                                : "font-semibold text-warn"
                            }
                          >
                            {numero(
                              Number(
                                fila.diferencia
                              )
                            )}{" "}
                            {fila.unidad ?? ""}
                          </span>
                        </td>

                        <td>

                          {fila.estado ===
                          "AJUSTADA" ? (
                            <span className="badge badge-info">
                              Ajustada
                            </span>
                          ) : fila.estado ===
                            "CONCILIADO" ? (
                            <span className="badge badge-ok">
                              Conciliado
                            </span>
                          ) : (
                            <span className="badge badge-warn">
                              Diferencia
                            </span>
                          )}

                        </td>

                        <td>

                          {Number(
                            fila.sincronizado
                          ) === 1 ? (
                            <span className="badge badge-ok">
                              Enviado
                            </span>
                          ) : (
                            <span className="badge badge-neutral">
                              Pendiente
                            </span>
                          )}

                        </td>

                        <td className="text-right">

                          {ajustada ? (
                            <span className="text-xs text-faint">
                              Ajuste aplicado
                            </span>
                          ) : tieneDiferencia && !puedeAjustar ? (
                            <span className="badge badge-warn">
                              Requiere autorización del supervisor
                            </span>
                          ) : tieneDiferencia && fila.responsable_id && fila.responsable_id === sesion?.id ? (
                            <span className="badge badge-warn" title="Separación de funciones: quien contó no autoriza su propio ajuste">
                              La autoriza otro supervisor
                            </span>
                          ) : tieneDiferencia ? (
                            <button
                              type="button"
                              onClick={() =>
                                generarAjuste(fila)
                              }
                              disabled={ajustando}
                              className="btn btn-secondary btn-sm"
                            >
                              <Wrench size={14} />

                              {ajustando
                                ? "Ajustando..."
                                : "Generar ajuste"}
                            </button>
                          ) : (
                            <span className="text-xs text-faint">
                              Sin ajuste
                            </span>
                          )}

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