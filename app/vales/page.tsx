"use client";

import { fechaLocalISO } from "@/lib/fechas";
import { esErrorDeRed, guardarPendiente } from "@/lib/cola-offline";
import { useSesion } from "@/components/SesionContext";
import { EXPLOSIVOS, unidadDe } from "@/lib/catalogo";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  Plus,
  Save,
  Trash2,
} from "lucide-react";

type Producto = {
  explosivo: string;
  cantidad: string;
  unidad: string;
  lote: string;
};

function productoVacio(): Producto {
  return {
    explosivo: "",
    cantidad: "",
    unidad: "KG",
    lote: "",
  };
}

const hoy = fechaLocalISO();

type Supervisor = { id: string; nombre: string; cargo: string | null };

// Última lista recibida: permite elegir el supervisor también sin conexión.
const CLAVE_SUPERVISORES = "mineblast.supervisores";

function supervisoresGuardados(): Supervisor[] {
  try {
    const lista = JSON.parse(window.localStorage.getItem(CLAVE_SUPERVISORES) ?? "[]");
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

async function cargarSupervisores(): Promise<Supervisor[]> {
  try {
    const r = await fetch("/api/vales/supervisores", { cache: "no-store" });
    if (!r.ok) return supervisoresGuardados();
    const { datos } = (await r.json()) as { datos: Supervisor[] };
    try {
      window.localStorage.setItem(CLAVE_SUPERVISORES, JSON.stringify(datos));
    } catch {
      // Sin almacenamiento local la lista sigue disponible mientras la página esté abierta.
    }
    return datos;
  } catch {
    return supervisoresGuardados();
  }
}

export default function NuevoValePage() {
  const sesion = useSesion();
  const [form, setForm] = useState({
    numero_vale: "",
    fecha_vale: hoy,
    fecha_disparo: hoy,
    turno: "DIA",
    sector: "",
    labor: "",
    nivel: "",
    tipo: "DESARROLLO",
    tipo_diagrama: "",
    supervisor: "",
  });

  const [productos, setProductos] = useState<Producto[]>([
    productoVacio(),
  ]);

  const [supervisores, setSupervisores] = useState<Supervisor[]>([]);

  useEffect(() => {
    let vigente = true;
    cargarSupervisores().then((lista) => {
      if (vigente) setSupervisores(lista);
    });
    return () => {
      vigente = false;
    };
  }, []);

  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");

  function actualizarCampo(
    campo: keyof typeof form,
    valor: string
  ) {
    setForm((anterior) => ({
      ...anterior,
      [campo]: valor,
    }));
  }

  function actualizarProducto(
    index: number,
    campo: keyof Producto,
    valor: string
  ) {
    setProductos((anteriores) =>
      anteriores.map((producto, i) =>
        i === index
          ? {
              ...producto,
              [campo]: valor,
              // La unidad la fija el catálogo: cada explosivo se controla en una sola unidad.
              ...(campo === "explosivo" && unidadDe(valor) ? { unidad: unidadDe(valor) as string } : {}),
            }
          : producto
      )
    );
  }

  function agregarProducto() {
    setProductos((anteriores) => [
      ...anteriores,
      productoVacio(),
    ]);
  }

  function eliminarProducto(index: number) {
    setProductos((anteriores) => {
      if (anteriores.length === 1) {
        return anteriores;
      }

      return anteriores.filter((_, i) => i !== index);
    });
  }

  function limpiarFormulario() {
    setForm({
      numero_vale: "",
      fecha_vale: hoy,
      fecha_disparo: hoy,
      turno: "DIA",
      sector: "",
      labor: "",
      nivel: "",
      tipo: "DESARROLLO",
      tipo_diagrama: "",
      supervisor: "",
    });

    setProductos([
      productoVacio(),
    ]);
  }

  async function guardarVale(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    setMensaje("");
    setError("");

    if (!form.numero_vale.trim()) {
      setError("Debes ingresar el número de vale.");
      return;
    }

    if (!form.fecha_vale) {
      setError("Debes indicar la fecha del vale.");
      return;
    }

    if (!form.turno) {
      setError("Debes seleccionar el turno.");
      return;
    }

    if (!form.labor.trim()) {
      setError("Debes indicar la labor.");
      return;
    }

    const detalle = productos.map((producto) => ({
      explosivo: producto.explosivo.trim(),
      cantidad: Number(producto.cantidad),
      unidad: producto.unidad.trim(),
      lote: producto.lote.trim(),
    }));

    for (let i = 0; i < detalle.length; i++) {
      const producto = detalle[i];

      if (!producto.explosivo) {
        setError(
          `Debes seleccionar el explosivo del producto ${i + 1}.`
        );
        return;
      }

      if (
        !Number.isFinite(producto.cantidad) ||
        producto.cantidad <= 0
      ) {
        setError(
          `La cantidad del producto ${i + 1} debe ser mayor a cero.`
        );
        return;
      }

      if (!producto.unidad) {
        setError(
          `Debes seleccionar la unidad del producto ${i + 1}.`
        );
        return;
      }

      if (!producto.lote) {
        setError(
          `Debes ingresar el lote del producto ${i + 1}.`
        );
        return;
      }
    }

    /*
     * El identificador se genera en la tablet al guardar: si no hay señal el
     * vale queda en la cola local con este mismo UUID y, al reenviarlo, el
     * servidor reconoce que es el mismo registro (no se duplica).
     */
    const registroUuid = crypto.randomUUID();
    const cuerpo = {
      ...form,
      numero_vale: form.numero_vale.trim(),
      sector: form.sector.trim(),
      labor: form.labor.trim(),
      nivel: form.nivel.trim(),
      tipo_diagrama: form.tipo_diagrama.trim(),
      supervisor: form.supervisor.trim(),
      detalle,
    };

    async function guardarSinConexion() {
      await guardarPendiente({
        id: registroUuid,
        url: "/api/vales",
        cuerpo,
        usuario: sesion?.usuario ?? "",
        descripcion: `Vale ${cuerpo.numero_vale} · ${cuerpo.labor} · turno ${cuerpo.turno}`,
        capturado_en: new Date().toISOString(),
      });
      setMensaje(
        `Sin conexión: el vale ${cuerpo.numero_vale} quedó guardado en esta tablet y se enviará solo cuando vuelva la señal.`
      );
      limpiarFormulario();
    }

    try {
      setGuardando(true);

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        await guardarSinConexion();
        return;
      }

      let respuesta: Response;
      try {
        respuesta = await fetch("/api/vales", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ...cuerpo, registro_uuid: registroUuid }),
        });
      } catch (e) {
        if (esErrorDeRed(e)) {
          await guardarSinConexion();
          return;
        }
        throw e;
      }

      const resultado = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(
          resultado.detalle
            ? `${resultado.error} ${resultado.detalle}`
            : resultado.error ??
              "No fue posible guardar el vale."
        );
      }

      setMensaje(
        `Vale ${form.numero_vale} guardado correctamente. ID local: ${resultado.vale_id}.`
      );

      limpiarFormulario();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "No fue posible guardar el vale."
      );
    } finally {
      setGuardando(false);
    }
  }

  return (
    <main className="page">
      <header className="page-head">
          <div>
            <h1 className="page-title">
              Nuevo vale de explosivos
            </h1>

            <p className="page-subtitle">
              Registro operacional MineBlast Control
            </p>
          </div>

          <Link
            href="/vales/lista"
            className="btn btn-secondary"
          >
            <ArrowLeft size={16} />
            Volver
          </Link>
        </header>

      <div className="space-y-6">

        <form
          onSubmit={guardarVale}
          className="space-y-6"
        >

          {/* DATOS GENERALES */}

          <section className="panel">

            <div className="panel-head">
              <div>
              <h2 className="panel-title">
                Información del vale
              </h2>

              <p className="panel-subtitle">
                Datos generales del registro.
              </p>
              </div>
            </div>

            <div className="grid gap-x-5 gap-y-4 p-5 md:grid-cols-2 lg:grid-cols-3">

              <Campo label="Número de vale" requerido>
                <input
                  value={form.numero_vale}
                  onChange={(e) =>
                    actualizarCampo(
                      "numero_vale",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  placeholder="Ej: 00125"
                  required
                />
              </Campo>

              <Campo label="Fecha vale" requerido>
                <input
                  type="date"
                  value={form.fecha_vale}
                  onChange={(e) =>
                    actualizarCampo(
                      "fecha_vale",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  required
                />
              </Campo>

              <Campo label="Fecha disparo">
                <input
                  type="date"
                  value={form.fecha_disparo}
                  onChange={(e) =>
                    actualizarCampo(
                      "fecha_disparo",
                      e.target.value
                    )
                  }
                  className="mine-input"
                />
              </Campo>

              <Campo label="Turno" requerido>
                <select
                  value={form.turno}
                  onChange={(e) =>
                    actualizarCampo(
                      "turno",
                      e.target.value
                    )
                  }
                  className="mine-select"
                  required
                >
                  <option value="DIA">
                    Día
                  </option>

                  <option value="NOCHE">
                    Noche
                  </option>
                </select>
              </Campo>

              <Campo label="Sector">
                <input
                  value={form.sector}
                  onChange={(e) =>
                    actualizarCampo(
                      "sector",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  placeholder="Ej: Tránsito"
                />
              </Campo>

              <Campo label="Labor" requerido>
                <input
                  value={form.labor}
                  onChange={(e) =>
                    actualizarCampo(
                      "labor",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  placeholder="Ej: NP2 SUR"
                  required
                />
              </Campo>

              <Campo label="Nivel">
                <input
                  value={form.nivel}
                  onChange={(e) =>
                    actualizarCampo(
                      "nivel",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  placeholder="Ej: 900"
                />
              </Campo>

              <Campo label="Tipo">
                <select
                  value={form.tipo}
                  onChange={(e) =>
                    actualizarCampo(
                      "tipo",
                      e.target.value
                    )
                  }
                  className="mine-select"
                >
                  <option value="DESARROLLO">
                    Desarrollo
                  </option>

                  <option value="PRODUCCION">
                    Producción
                  </option>

                  <option value="DESQUINCHE">
                    Desquinche
                  </option>

                  <option value="OTRO">
                    Otro
                  </option>
                </select>
              </Campo>

              <Campo label="Tipo de diagrama">
                <input
                  value={form.tipo_diagrama}
                  onChange={(e) =>
                    actualizarCampo(
                      "tipo_diagrama",
                      e.target.value
                    )
                  }
                  className="mine-input"
                  placeholder="Ej: 4x4"
                />
              </Campo>

              <Campo label="Supervisor">
                <select
                  value={form.supervisor}
                  onChange={(e) =>
                    actualizarCampo(
                      "supervisor",
                      e.target.value
                    )
                  }
                  className="mine-select"
                  disabled={supervisores.length === 0}
                >
                  <option value="">
                    {supervisores.length === 0
                      ? "No hay supervisores registrados"
                      : "Seleccione un supervisor"}
                  </option>

                  {supervisores.map((s) => (
                    <option key={s.id} value={s.nombre}>
                      {s.cargo ? `${s.nombre} · ${s.cargo}` : s.nombre}
                    </option>
                  ))}
                </select>
              </Campo>

            </div>
          </section>

          {/* PRODUCTOS */}

          <section className="panel">

            <div className="panel-head">

              <div>
                <h2 className="panel-title">
                  Productos del vale
                </h2>

                <p className="panel-subtitle">
                  Cada producto debe tener explosivo, cantidad,
                  unidad y lote.
                </p>
              </div>

              <button
                type="button"
                onClick={agregarProducto}
                className="btn btn-secondary"
              >
                <Plus size={16} />
                Agregar producto
              </button>

            </div>

            <div className="space-y-3 p-5">

              {productos.map((producto, index) => (

                <div
                  key={index}
                  className="rounded-lg border border-line bg-sunken p-4"
                >

                  <div className="mb-4 flex items-center justify-between">

                    <p className="text-sm font-medium text-ink">
                      Producto {index + 1}
                    </p>

                    {productos.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          eliminarProducto(index)
                        }
                        className="btn btn-ghost btn-sm text-danger hover:text-danger"
                      >
                        <Trash2 size={14} />
                        Eliminar
                      </button>
                    )}

                  </div>

                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">

                    <Campo label="Explosivo" requerido>
                      <select
                        value={producto.explosivo}
                        onChange={(e) =>
                          actualizarProducto(
                            index,
                            "explosivo",
                            e.target.value
                          )
                        }
                        className="mine-select"
                        required
                      >
                        <option value="">
                          Seleccionar explosivo
                        </option>

                        {EXPLOSIVOS.map((explosivo) => (
                          <option
                            key={explosivo}
                            value={explosivo}
                          >
                            {explosivo}
                          </option>
                        ))}
                      </select>
                    </Campo>

                    <Campo label="Cantidad" requerido>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={producto.cantidad}
                        onChange={(e) =>
                          actualizarProducto(
                            index,
                            "cantidad",
                            e.target.value
                          )
                        }
                        className="mine-input"
                        placeholder="0"
                        required
                      />
                    </Campo>

                    <Campo label="Unidad" requerido>
                      <select
                        value={producto.unidad}
                        onChange={(e) =>
                          actualizarProducto(
                            index,
                            "unidad",
                            e.target.value
                          )
                        }
                        className="mine-select"
                        disabled={Boolean(unidadDe(producto.explosivo))}
                        title="La unidad la define el catálogo del explosivo"
                        required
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

                    <Campo label="Lote" requerido>
                      <input
                        value={producto.lote}
                        onChange={(e) =>
                          actualizarProducto(
                            index,
                            "lote",
                            e.target.value
                          )
                        }
                        className="mine-input"
                        placeholder="Ej: L-2611"
                        required
                      />
                    </Campo>

                  </div>

                </div>

              ))}

            </div>

          </section>

          {/* MENSAJES */}

          {mensaje && (
            <div className="notice notice-ok">
              <CheckCircle2
                size={18}
                className="mt-0.5 shrink-0"
              />

              <div>
                <p className="font-medium">
                  Vale guardado correctamente
                </p>

                <p className="mt-1">
                  {mensaje}
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="notice notice-danger">
              <CircleAlert
                size={18}
                className="mt-0.5 shrink-0"
              />

              <div>
                <p className="font-medium">
                  No se pudo guardar
                </p>

                <p className="mt-1">
                  {error}
                </p>
              </div>
            </div>
          )}

          {/* ACCIONES */}

          <div className="flex flex-col justify-end gap-3 border-t border-line pt-6 sm:flex-row">

            <Link
              href="/vales/lista"
              className="btn btn-secondary text-center"
            >
              Ver vales registrados
            </Link>

            <button
              type="submit"
              disabled={guardando}
              className="btn btn-primary min-w-52 justify-center"
            >
              <Save size={17} />

              {guardando
                ? "Guardando..."
                : "Guardar vale"}
            </button>

          </div>

        </form>
      </div>

    </main>
  );
}

function Campo({
  label,
  requerido,
  children,
}: {
  label: string;
  requerido?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="field-label">
        {label}

        {requerido && (
          <span className="field-required" aria-hidden="true">
            *
          </span>
        )}
      </span>

      {children}
    </label>
  );
}