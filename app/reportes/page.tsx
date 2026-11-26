"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  AlertTriangle,
  BarChart3,
  CalendarDays,
  Download,
  RefreshCcw,
  Scale,
} from "lucide-react";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import {
  categoriaTick,
  COLOR_GRAFICO,
  ejeTick,
  tooltipContenido,
  tooltipCursor,
  tooltipEtiqueta,
  tooltipItem,
} from "@/lib/graficos";

import { AvisoDW, type EstadoDW } from "@/components/AvisoDW";

import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import { textoOrigen, type OrigenDatos } from "@/lib/origen-datos";


type ReporteMetadata = {
  titulo: string;
  sistema: string;
  empresa: string;
  faena: string;
  anio: number;
  mes: number | null;
  generado_en: string;
  tipo_datos: string;
  origen_datos?: OrigenDatos;
};


type ReporteKpi = {
  metros_avance: number;
  toneladas: number;
  disparos: number;
  consumo_total: number;

  costo_total_explosivos: number;
  costo_por_metro: number;
  costo_por_tonelada: number;

  consumo_equivalente_total: number;
  consumo_equivalente_por_metro: number;
  consumo_equivalente_por_tonelada: number;
};


type ReporteConciliacion = {
  conciliaciones_realizadas: number;
  conciliaciones_correctas: number;
  conciliaciones_con_diferencia: number;
  faltantes: number;
  sobrantes: number;
  diferencia_absoluta_total: number;
  porcentaje_conciliacion_correcta: number;
};


type ConsumoExplosivo = {
  explosivo: string;
  cantidad_total: number;
};


type DetalleConciliacion = {
  fecha: string | null;
  explosivo: string;
  lote: string;
  unidad: string;

  stock_sistema: number;
  stock_fisico: number;
  diferencia: number;

  tipo_diferencia: string;
  estado: string;
  responsable: string;
};


type ReporteMensual = {
  metadata: ReporteMetadata;

  kpi: ReporteKpi;

  conciliacion: ReporteConciliacion;

  consumo_por_explosivo: ConsumoExplosivo[];

  detalle_conciliaciones: DetalleConciliacion[];

  observaciones: string[];
};


const meses = [
  { valor: "1", nombre: "Enero" },
  { valor: "2", nombre: "Febrero" },
  { valor: "3", nombre: "Marzo" },
  { valor: "4", nombre: "Abril" },
  { valor: "5", nombre: "Mayo" },
  { valor: "6", nombre: "Junio" },
  { valor: "7", nombre: "Julio" },
  { valor: "8", nombre: "Agosto" },
  { valor: "9", nombre: "Septiembre" },
  { valor: "10", nombre: "Octubre" },
  { valor: "11", nombre: "Noviembre" },
  { valor: "12", nombre: "Diciembre" },
];


function numero(
  valor: number,
  decimales = 0
) {
  return new Intl.NumberFormat(
    "es-CL",
    {
      minimumFractionDigits: decimales,
      maximumFractionDigits: decimales,
    }
  ).format(Number(valor ?? 0));
}


function dinero(valor: number) {
  return new Intl.NumberFormat(
    "es-CL",
    {
      style: "currency",
      currency: "CLP",
      maximumFractionDigits: 0,
    }
  ).format(Number(valor ?? 0));
}


function nombreMes(
  mes: number | null
) {
  if (!mes) {
    return "Todos los meses";
  }

  const encontrado =
    meses.find(
      (item) =>
        Number(item.valor) === mes
    );

  return (
    encontrado?.nombre ??
    String(mes)
  );
}


function formatearFecha(
  fecha: string | null
) {
  if (!fecha) {
    return "-";
  }

  try {
    return new Intl.DateTimeFormat(
      "es-CL",
      {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }
    ).format(
      // «2026-10-14» es una fecha de calendario: se interpreta en hora
      // local, no como medianoche UTC (que en Chile mostraría el día 13).
      /^\d{4}-\d{2}-\d{2}$/.test(fecha)
        ? new Date(`${fecha}T00:00:00`)
        : new Date(fecha)
    );
  } catch {
    return fecha;
  }
}


export default function ReportesPage() {
  const [anio, setAnio] =
    useState("2026");

  const [mes, setMes] =
    useState("10");

  const [reporte, setReporte] =
    useState<ReporteMensual | null>(
      null
    );

  const [cargando, setCargando] =
    useState(true);

  const [
    exportando,
    setExportando,
  ] =
    useState(false);

  const [error, setError] =
    useState("");


  const pdfRef =
    useRef<HTMLDivElement | null>(
      null
    );


  const [estadoDW, setEstadoDW] =
    useState<EstadoDW | null>(null);


  async function verificarDW(forzar = false) {
    try {
      setEstadoDW(null);
      const r = await fetch(
        `/api/analytics/estado${forzar ? "?reintentar=1" : ""}`,
        { cache: "no-store" }
      );
      const json = (await r.json()) as EstadoDW;
      setEstadoDW(json);
      if (json.disponible) {
        cargarReporte();
      } else {
        setCargando(false);
      }
    } catch {
      setEstadoDW({
        disponible: false,
        mensaje: "No hubo respuesta del servidor de la aplicación.",
      });
      setCargando(false);
    }
  }


  useEffect(() => {
    verificarDW();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  async function cargarReporte() {
    try {
      setCargando(true);
      setError("");

      const params =
        new URLSearchParams();

      params.set("anio", anio);

      if (mes) {
        params.set("mes", mes);
      }


      const response =
        await fetch(
          `/api/reportes/mensual?${params.toString()}`,
          {
            cache: "no-store",
          }
        );


      const json =
        await response.json();


      if (!response.ok) {
        throw new Error(
          json.detalle ??
            json.error ??
            "No fue posible generar el reporte."
        );
      }


      setReporte(json);

    } catch (e) {
      console.error(e);

      setError(
        e instanceof Error
          ? e.message
          : "Error generando reporte."
      );

    } finally {
      setCargando(false);
    }
  }


  async function exportarPDF() {
    if (
      !pdfRef.current ||
      !reporte
    ) {
      return;
    }


    try {
      setExportando(true);


      const canvas =
        await html2canvas(
          pdfRef.current,
          {
            scale: 2,
            useCORS: true,
            backgroundColor: "#ffffff",
            logging: false,
          }
        );


      const imagen =
        canvas.toDataURL(
          "image/png",
          1
        );


      const pdf =
        new jsPDF({
          orientation: "portrait",
          unit: "mm",
          format: "a4",
        });


      const anchoPagina =
        pdf.internal.pageSize.getWidth();

      const altoPagina =
        pdf.internal.pageSize.getHeight();


      const margen = 8;


      const anchoDisponible =
        anchoPagina -
        margen * 2;


      const altoImagen =
        (
          canvas.height *
          anchoDisponible
        ) /
        canvas.width;


      let altoRestante =
        altoImagen;


      let posicionY =
        margen;


      pdf.addImage(
        imagen,
        "PNG",
        margen,
        posicionY,
        anchoDisponible,
        altoImagen
      );


      altoRestante -=
        altoPagina -
        margen * 2;


      while (
        altoRestante > 0
      ) {
        pdf.addPage();


        posicionY =
          margen -
          (
            altoImagen -
            altoRestante
          );


        pdf.addImage(
          imagen,
          "PNG",
          margen,
          posicionY,
          anchoDisponible,
          altoImagen
        );


        altoRestante -=
          altoPagina -
          margen * 2;
      }


      /*
       * Encabezado y pie en cada página. Las franjas de margen se cubren de
       * blanco: el contenido de la imagen que cae ahí ya se ve en la página
       * vecina, así que no se pierde nada.
       */
      const totalPaginas = pdf.getNumberOfPages();
      const periodo = `${nombreMes(reporte.metadata.mes)} ${reporte.metadata.anio}`;
      for (let i = 1; i <= totalPaginas; i++) {
        pdf.setPage(i);
        pdf.setFillColor(255, 255, 255);
        pdf.rect(0, 0, anchoPagina, margen, "F");
        pdf.rect(0, altoPagina - margen, anchoPagina, margen, "F");
        pdf.setFontSize(7);
        pdf.setTextColor(90, 100, 115);
        if (i > 1) pdf.text(`MineBlast Control · Reporte mensual · ${periodo}`, margen, margen - 3);
        pdf.text(
          `Generado el ${new Date(reporte.metadata.generado_en).toLocaleString("es-CL")} · Fuente: Databricks (mineblast)`,
          margen,
          altoPagina - 3
        );
        pdf.text(`Página ${i} de ${totalPaginas}`, anchoPagina - margen, altoPagina - 3, { align: "right" });
      }


      const nombreArchivo =
        `MineBlast_Reporte_${nombreMes(
          reporte.metadata.mes
        )}_${reporte.metadata.anio}.pdf`
          .replaceAll(
            " ",
            "_"
          );


      pdf.save(
        nombreArchivo
      );

    } catch (e) {
      console.error(e);

      setError(
        e instanceof Error
          ? e.message
          : "No fue posible exportar el PDF."
      );

    } finally {
      setExportando(false);
    }
  }


  const consumoGrafico =
    useMemo(() => {
      return (
        reporte
          ?.consumo_por_explosivo ??
        []
      ).slice(
        0,
        8
      );
    }, [reporte]);


  return (
    <main className="page">
      <section>

        <header className="page-head">

          <div>

            <h1 className="page-title">
              Reporte mensual
            </h1>
            <p className="page-subtitle">
              Consolidado operacional, económico y de conciliación.
            </p>

          </div>


          <div className="flex flex-wrap items-end gap-3">

            <label className="block">

              <span className="field-label">
                Año
              </span>

              <select
                value={anio}
                onChange={(e) =>
                  setAnio(
                    e.target.value
                  )
                }
                className="field min-w-28"
              >

                <option value="2026">
                  2026
                </option>

                <option value="2025">
                  2025
                </option>

                <option value="2024">
                  2024
                </option>

                <option value="2023">
                  2023
                </option>

                <option value="2022">
                  2022
                </option>

              </select>

            </label>


            <label className="block">

              <span className="field-label">
                Mes
              </span>

              <select
                value={mes}
                onChange={(e) =>
                  setMes(
                    e.target.value
                  )
                }
                className="field min-w-28"
              >

                <option value="">
                  Todos
                </option>

                {meses.map(
                  (item) => (

                    <option
                      key={
                        item.valor
                      }
                      value={
                        item.valor
                      }
                    >
                      {item.nombre}
                    </option>

                  )
                )}

              </select>

            </label>


            <button
              type="button"
              onClick={
                cargarReporte
              }
              disabled={
                cargando
              }
              className="btn btn-primary"
            >

              <RefreshCcw
                size={16}
                className={
                  cargando
                    ? "animate-spin"
                    : ""
                }
              />

              Generar reporte

            </button>


            <button
              type="button"
              onClick={
                exportarPDF
              }
              disabled={
                !reporte ||
                cargando ||
                exportando
              }
              className="btn btn-secondary"
            >

              <Download
                size={16}
              />

              {exportando
                ? "Exportando..."
                : "Exportar PDF"}

            </button>

          </div>

        </header>


        {estadoDW && !estadoDW.disponible ? (

          <AvisoDW
            estado={estadoDW}
            onReintentar={() => verificarDW(true)}
          />

        ) : (<>

        {error && (

          <div className="notice notice-danger mb-6">
            {error}
          </div>

        )}


        {cargando ? (

          <div className="panel px-6 py-16 text-center text-sm text-muted">

            Preparando el reporte…

          </div>

        ) : !reporte ? (

          <div className="panel px-6 py-16 text-center text-sm text-muted">

            No existe información para mostrar.

          </div>

        ) : (

          <>

            <section className="panel overflow-hidden">

              <div className="panel-head">

                <div className="flex w-full flex-col justify-between gap-4 lg:flex-row lg:items-center">
                  <div>
                    <h2 className="text-lg font-semibold tracking-tight text-ink">
                      {
                        reporte
                          .metadata
                          .titulo
                      }
                    </h2>

                    <p className="mt-1 text-sm text-muted">

                      {
                        reporte
                          .metadata
                          .empresa
                      }

                      {" · "}

                      {
                        reporte
                          .metadata
                          .faena
                      }

                    </p>

                  </div>


                  <div className="rounded-lg border border-line bg-sunken px-4 py-2.5 text-sm">

                    <div className="flex items-center gap-2 text-ink-2">

                      <CalendarDays
                        size={15}
                      />

                      <span>

                        {nombreMes(
                          reporte
                            .metadata
                            .mes
                        )}

                        {" "}

                        {
                          reporte
                            .metadata
                            .anio
                        }

                      </span>

                    </div>


                    <p className="mt-1 text-xs text-muted">
                      Generado por MineBlast Control
                    </p>

                  </div>

                </div>

              </div>


              <div>
                <div className="metric-grid grid-cols-2 rounded-none border-0 lg:grid-cols-5">

                  <KpiReporte
                    titulo="Avance"
                    valor={`${numero(
                      reporte
                        .kpi
                        .metros_avance,
                      2
                    )} m`}
                  />


                  <KpiReporte
                    titulo="Toneladas"
                    valor={`${numero(
                      reporte
                        .kpi
                        .toneladas,
                      1
                    )} t`}
                  />


                  <KpiReporte
                    titulo="Disparos"
                    valor={numero(
                      reporte
                        .kpi
                        .disparos
                    )}
                  />


                  <KpiReporte
                    titulo="Costo explosivos"
                    valor={dinero(
                      reporte
                        .kpi
                        .costo_total_explosivos
                    )}
                  />


                  <KpiReporte
                    titulo="Consumo total"
                    valor={numero(
                      reporte
                        .kpi
                        .consumo_total,
                      2
                    )}
                  />

                </div>


                <div className="metric-grid grid-cols-2 rounded-none border-0 border-t lg:grid-cols-5">

                  <KpiReporte
                    titulo="Costo / metro"
                    valor={dinero(
                      reporte
                        .kpi
                        .costo_por_metro
                    )}
                  />


                  <KpiReporte
                    titulo="Costo / tonelada"
                    valor={dinero(
                      reporte
                        .kpi
                        .costo_por_tonelada
                    )}
                  />


                  <KpiReporte
                    titulo="Consumo equivalente"
                    valor={numero(
                      reporte
                        .kpi
                        .consumo_equivalente_total,
                      2
                    )}
                  />


                  <KpiReporte
                    titulo="Eq. / metro"
                    valor={numero(
                      reporte
                        .kpi
                        .consumo_equivalente_por_metro,
                      3
                    )}
                  />


                  <KpiReporte
                    titulo="Eq. / tonelada"
                    valor={numero(
                      reporte
                        .kpi
                        .consumo_equivalente_por_tonelada,
                      4
                    )}
                  />

                </div>

              </div>

            </section>


            <div className="mt-6 grid gap-6 lg:grid-cols-[1.2fr_1fr]">

              <Panel
                titulo="Consumo por explosivo"
                subtitulo="Principales productos utilizados durante el período."
              >

                {consumoGrafico.length ===
                0 ? (

                  <SinDatos />

                ) : (

                  <div className="h-[360px]">

                    <ResponsiveContainer
                      width="100%"
                      height="100%"
                    >

                      <BarChart
                        data={
                          consumoGrafico
                        }
                        layout="vertical"
                        margin={{
                          top: 5,
                          right: 25,
                          left: 45,
                          bottom: 5,
                        }}
                      >

                        <CartesianGrid
                          stroke={COLOR_GRAFICO.grilla}
                          horizontal={
                            false
                          }
                        />


                        <XAxis
                          type="number"
                          axisLine={false}
                          tickLine={false}
                          tick={ejeTick}
                        />


                        <YAxis
                          type="category"
                          dataKey="explosivo"
                          width={165}
                          axisLine={false}
                          tickLine={false}
                          tick={categoriaTick}
                        />


                        <Tooltip
                          formatter={(
                            valor
                          ) => [
                            numero(
                              Number(
                                valor
                              ),
                              2
                            ),
                            "Cantidad",
                          ]}
                          contentStyle={tooltipContenido}
                          labelStyle={tooltipEtiqueta}
                          itemStyle={tooltipItem}
                          cursor={tooltipCursor}
                        />


                        <Bar
                          dataKey="cantidad_total"
                          maxBarSize={22}
                          fill={COLOR_GRAFICO.serie1}
                          radius={[
                            0,
                            4,
                            4,
                            0,
                          ]}
                        />

                      </BarChart>

                    </ResponsiveContainer>

                  </div>

                )}

              </Panel>


              <Panel
                titulo="Control de conciliación"
                subtitulo="Resumen de diferencias entre inventario físico y sistema."
              >

                <div className="metric-grid grid-cols-2">
                  <MiniKpi
                    titulo="Conciliaciones"
                    valor={numero(
                      reporte
                        .conciliacion
                        .conciliaciones_realizadas
                    )}
                  />


                  <MiniKpi
                    titulo="Correctas"
                    valor={numero(
                      reporte
                        .conciliacion
                        .conciliaciones_correctas
                    )}
                  />


                  <MiniKpi
                    titulo="Con diferencia"
                    valor={numero(
                      reporte
                        .conciliacion
                        .conciliaciones_con_diferencia
                    )}
                  />


                  <MiniKpi
                    titulo="% correcto"
                    valor={`${numero(
                      reporte
                        .conciliacion
                        .porcentaje_conciliacion_correcta,
                      2
                    )}%`}
                  />


                  <MiniKpi
                    titulo="Faltantes"
                    valor={numero(
                      reporte
                        .conciliacion
                        .faltantes
                    )}
                  />


                  <MiniKpi
                    titulo="Sobrantes"
                    valor={numero(
                      reporte
                        .conciliacion
                        .sobrantes
                    )}
                  />

                </div>


                <div className="notice notice-warn mt-4 items-center">
                  <AlertTriangle
                    size={18}
                    className="shrink-0"
                  />
                  <div className="flex flex-1 flex-wrap items-baseline justify-between gap-x-4">
                    <p className="font-medium">
                      Diferencia absoluta acumulada
                    </p>
                    <p className="tnum text-xl font-semibold">

                        {numero(
                          reporte
                            .conciliacion
                            .diferencia_absoluta_total,
                          2
                      )}
                    </p>
                  </div>
                </div>
              </Panel>

            </div>


            <section className="panel mt-6 overflow-hidden">

              <div className="panel-head">
                <div className="flex items-center gap-2">

                  <BarChart3
                    size={17}
                    className="text-muted"
                  />


                  <h3 className="panel-title">
                    Detalle de consumo por explosivo
                  </h3>

                </div>

              </div>


              <div className="overflow-x-auto">

                <table className="table min-w-[650px]">

                  <thead>

                    <tr>

                      <th>
                        Explosivo
                      </th>


                      <th className="num">
                        Cantidad total
                      </th>

                    </tr>

                  </thead>


                  <tbody>

                    {reporte
                      .consumo_por_explosivo
                      .length ===
                    0 ? (

                      <tr>

                        <td
                          colSpan={2}
                          className="table-empty"
                        >
                          No existen registros.
                        </td>

                      </tr>

                    ) : (

                      reporte
                        .consumo_por_explosivo
                        .map(
                          (
                            item,
                            index
                          ) => (

                            <tr
                              key={`${item.explosivo}-${index}`}
                             
                            >

                              <td className="font-medium text-ink">
                                {
                                  item.explosivo
                                }
                              </td>


                              <td className="num">

                                {numero(
                                  item.cantidad_total,
                                  2
                                )}

                              </td>

                            </tr>

                          )
                        )

                    )}

                  </tbody>

                </table>

              </div>

            </section>


            <section className="panel mt-6 overflow-hidden">

              <div className="panel-head">
                <div className="flex items-center gap-2">

                  <Scale
                    size={17}
                    className="text-muted"
                  />


                  <h3 className="panel-title">
                    Detalle de conciliaciones
                  </h3>

                </div>

              </div>


              <div className="overflow-x-auto">

                <table className="table min-w-[1000px]">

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
                        Tipo
                      </th>

                      <th>
                        Estado
                      </th>

                      <th>
                        Responsable
                      </th>

                    </tr>

                  </thead>


                  <tbody>

                    {reporte
                      .detalle_conciliaciones
                      .length ===
                    0 ? (

                      <tr>

                        <td
                          colSpan={9}
                          className="table-empty"
                        >
                          No existen conciliaciones para el período.
                        </td>

                      </tr>

                    ) : (

                      reporte
                        .detalle_conciliaciones
                        .map(
                          (
                            item,
                            index
                          ) => (

                            <tr
                              key={`${item.fecha}-${item.explosivo}-${item.lote}-${index}`}
                             
                            >

                              <td className="tnum whitespace-nowrap">

                                {formatearFecha(
                                  item.fecha
                                )}

                              </td>


                              <td className="min-w-[9rem] whitespace-normal font-medium text-ink">

                                {
                                  item.explosivo
                                }

                              </td>


                              <td className="code">

                                {
                                  item.lote
                                }

                              </td>


                              <td className="num whitespace-nowrap">

                                {numero(
                                  item.stock_sistema,
                                  2
                                )}

                                {" "}

                                {
                                  item.unidad
                                }

                              </td>


                              <td className="num whitespace-nowrap">

                                {numero(
                                  item.stock_fisico,
                                  2
                                )}

                                {" "}

                                {
                                  item.unidad
                                }

                              </td>


                              <td
                                className={`num whitespace-nowrap font-semibold ${
                                  item.diferencia <
                                  0
                                    ? "text-warn"
                                    : item.diferencia >
                                        0
                                      ? "text-info"
                                      : "text-ink-2"
                                }`}
                              >

                                {numero(
                                  item.diferencia,
                                  2
                                )}

                                {" "}

                                {
                                  item.unidad
                                }

                              </td>


                              <td>

                                <Badge
                                  texto={
                                    item.tipo_diferencia
                                  }
                                />

                              </td>


                              <td>
                                <BadgeEstado
                                  estado={
                                    item.estado
                                  }
                                />
                              </td>


                              <td>

                                {
                                  item.responsable
                                }

                              </td>

                            </tr>

                          )
                        )

                    )}

                  </tbody>

                </table>

              </div>

            </section>


            <section className="panel mt-6 px-5 py-4">

              <h3 className="panel-title">
                Observaciones del reporte
              </h3>


              <div className="mt-4 space-y-3">

                {reporte
                  .observaciones
                  .map(
                    (
                      observacion,
                      index
                    ) => (

                      <div
                        key={
                          index
                        }
                        className="flex gap-3 text-sm leading-6 text-ink-2 before:mt-2.5 before:h-1 before:w-1 before:shrink-0 before:rounded-full before:bg-faint"
                      >

                        {
                          observacion
                        }

                      </div>

                    )
                  )}

              </div>

            </section>


            <div
              className="fixed left-[-20000px] top-0"
              aria-hidden="true"
            >

              <div
                ref={pdfRef}
                style={{
                  width: "1100px",
                  background: "#ffffff",
                  color: "#101c2b",
                  padding: "42px",
                  fontFamily:
                    "Geist, Arial, sans-serif",
                }}
              >

                <div
                  style={{
                    borderBottom:
                      "3px solid #f26b12",
                    paddingBottom:
                      "22px",
                    marginBottom:
                      "28px",
                  }}
                >

                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/marca/logo-claro.png"
                    alt="MineBlast Control"
                    style={{ height: "52px", width: "auto", display: "block" }}
                  />


                  <h1
                    style={{
                    fontWeight: 600,
                      fontSize:
                        "28px",
                      margin:
                        "8px 0 8px 0",
                      color:
                        "#101c2b",
                    }}
                  >
                    Reporte Mensual de Gestión de Explosivos
                  </h1>


                  <div
                    style={{
                      fontSize:
                        "14px",
                      color:
                        "#3d4b5c",
                    }}
                  >

                    {
                      reporte
                        .metadata
                        .empresa
                    }

                    {" · "}

                    {
                      reporte
                        .metadata
                        .faena
                    }

                    {" · "}

                    {nombreMes(
                      reporte
                        .metadata
                        .mes
                    )}

                    {" "}

                    {
                      reporte
                        .metadata
                        .anio
                    }

                  </div>

                </div>

                {/* Origen y fuente de los datos: nunca presentar datos sintéticos como operacionales */}
                <div
                  style={{
                    border: "1px solid #d9dee5",
                    borderLeft: `4px solid ${reporte.metadata.origen_datos?.clasificacion === "OPERACIONAL" ? "#1f7a4d" : "#b7791f"}`,
                    borderRadius: "6px",
                    padding: "12px 16px",
                    marginBottom: "26px",
                    fontSize: "13px",
                    color: "#3d4b5c",
                    lineHeight: 1.5,
                  }}
                >
                  <div style={{ fontWeight: 600, color: "#101c2b" }}>
                    {reporte.metadata.origen_datos
                      ? textoOrigen(reporte.metadata.origen_datos)
                      : "Origen de los datos no informado por el servidor."}
                  </div>
                  <div>
                    {reporte.metadata.origen_datos
                      ? `Avance y producción: ${reporte.metadata.origen_datos.avance_produccion}. Fuente: ${reporte.metadata.origen_datos.fuente}.`
                      : null}{" "}
                    Generado el {new Date(reporte.metadata.generado_en).toLocaleString("es-CL")} por MineBlast Control. Documento de
                    gestión interna: no reemplaza los libros ni los registros oficiales exigidos por la normativa.
                  </div>
                </div>


                <h2
                  style={{
                    fontWeight: 600,
                    fontSize:
                      "19px",
                    marginBottom:
                      "14px",
                  }}
                >
                  1. Resumen ejecutivo
                </h2>


                <div
                  style={{
                    display:
                      "grid",
                    gridTemplateColumns:
                      "repeat(3, 1fr)",
                    gap:
                      "12px",
                    marginBottom:
                      "30px",
                  }}
                >

                  <KpiPDF
                    titulo="Avance"
                    valor={`${numero(
                      reporte
                        .kpi
                        .metros_avance,
                      2
                    )} m`}
                  />


                  <KpiPDF
                    titulo="Toneladas"
                    valor={`${numero(
                      reporte
                        .kpi
                        .toneladas,
                      1
                    )} t`}
                  />


                  <KpiPDF
                    titulo="Disparos"
                    valor={numero(
                      reporte
                        .kpi
                        .disparos
                    )}
                  />


                  <KpiPDF
                    titulo="Costo explosivos"
                    valor={dinero(
                      reporte
                        .kpi
                        .costo_total_explosivos
                    )}
                  />


                  <KpiPDF
                    titulo="Costo / metro"
                    valor={dinero(
                      reporte
                        .kpi
                        .costo_por_metro
                    )}
                  />


                  <KpiPDF
                    titulo="Costo / tonelada"
                    valor={dinero(
                      reporte
                        .kpi
                        .costo_por_tonelada
                    )}
                  />

                </div>


                <h2
                  style={{
                    fontWeight: 600,
                    fontSize:
                      "19px",
                    marginBottom:
                      "14px",
                  }}
                >
                  2. Indicadores de consumo equivalente
                </h2>


                <table
                  style={
                    tablaPDF
                  }
                >

                  <thead>

                    <tr>

                      <ThPDF>
                        Indicador
                      </ThPDF>

                      <ThPDF>
                        Resultado
                      </ThPDF>

                    </tr>

                  </thead>


                  <tbody>

                    <TrPDF
                      nombre="Consumo equivalente total"
                      valor={numero(
                        reporte
                          .kpi
                          .consumo_equivalente_total,
                        2
                      )}
                    />


                    <TrPDF
                      nombre="Consumo equivalente por metro"
                      valor={numero(
                        reporte
                          .kpi
                          .consumo_equivalente_por_metro,
                        3
                      )}
                    />


                    <TrPDF
                      nombre="Consumo equivalente por tonelada"
                      valor={numero(
                        reporte
                          .kpi
                          .consumo_equivalente_por_tonelada,
                        4
                      )}
                    />

                  </tbody>

                </table>


                <h2
                  style={{
                    fontWeight: 600,
                    fontSize:
                      "19px",
                    marginTop:
                      "32px",
                    marginBottom:
                      "8px",
                  }}
                >
                  3. Distribución de consumo por explosivo
                </h2>


                <p
                  style={{
                    fontSize:
                      "12px",
                    color:
                      "#5c6b7e",
                    marginBottom:
                      "18px",
                  }}
                >
                  Principales explosivos utilizados durante el período seleccionado.
                </p>


                <GraficoConsumoPDF
                  datos={
                    reporte
                      .consumo_por_explosivo
                      .slice(
                        0,
                        8
                      )
                  }
                />


                <h2
                  style={{
                    fontWeight: 600,
                    fontSize:
                      "19px",
                    marginTop:
                      "32px",
                    marginBottom:
                      "14px",
                  }}
                >
                  4. Detalle de consumo por explosivo
                </h2>


                <table
                  style={
                    tablaPDF
                  }
                >

                  <thead>

                    <tr>

                      <ThPDF>
                        Explosivo
                      </ThPDF>

                      <ThPDF>
                        Cantidad total
                      </ThPDF>

                    </tr>

                  </thead>


                  <tbody>

                    {reporte
                      .consumo_por_explosivo
                      .map(
                        (
                          item,
                          index
                        ) => (

                          <tr
                            key={
                              index
                            }
                          >

                            <TdPDF>

                              {
                                item.explosivo
                              }

                            </TdPDF>


                            <TdPDF>

                              {numero(
                                item.cantidad_total,
                                2
                              )}

                            </TdPDF>

                          </tr>

                        )
                      )}

                  </tbody>

                </table>


                <h2
                  style={{
                    fontWeight: 600,
                    fontSize:
                      "19px",
                    marginTop:
                      "32px",
                    marginBottom:
                      "14px",
                  }}
                >
                  5. Conciliación de inventario
                </h2>


                <div
                  style={{
                    display:
                      "grid",
                    gridTemplateColumns:
                      "repeat(3, 1fr)",
                    gap:
                      "12px",
                    marginBottom:
                      "20px",
                  }}
                >

                  <KpiPDF
                    titulo="Conciliaciones"
                    valor={numero(
                      reporte
                        .conciliacion
                        .conciliaciones_realizadas
                    )}
                  />


                  <KpiPDF
                    titulo="Correctas"
                    valor={numero(
                      reporte
                        .conciliacion
                        .conciliaciones_correctas
                    )}
                  />


                  <KpiPDF
                    titulo="Con diferencias"
                    valor={numero(
                      reporte
                        .conciliacion
                        .conciliaciones_con_diferencia
                    )}
                  />


                  <KpiPDF
                    titulo="Faltantes"
                    valor={numero(
                      reporte
                        .conciliacion
                        .faltantes
                    )}
                  />


                  <KpiPDF
                    titulo="Sobrantes"
                    valor={numero(
                      reporte
                        .conciliacion
                        .sobrantes
                    )}
                  />


                  <KpiPDF
                    titulo="% conciliación correcta"
                    valor={`${numero(
                      reporte
                        .conciliacion
                        .porcentaje_conciliacion_correcta,
                      2
                    )}%`}
                  />

                </div>


                <table
                  style={
                    tablaPDF
                  }
                >

                  <thead>

                    <tr>

                      <ThPDF>
                        Fecha
                      </ThPDF>

                      <ThPDF>
                        Explosivo
                      </ThPDF>

                      <ThPDF>
                        Lote
                      </ThPDF>

                      <ThPDF>
                        Sistema
                      </ThPDF>

                      <ThPDF>
                        Físico
                      </ThPDF>

                      <ThPDF>
                        Diferencia
                      </ThPDF>

                      <ThPDF>
                        Estado
                      </ThPDF>

                    </tr>

                  </thead>


                  <tbody>

                    {reporte
                      .detalle_conciliaciones
                      .map(
                        (
                          item,
                          index
                        ) => (

                          <tr
                            key={
                              index
                            }
                          >

                            <TdPDF>

                              {formatearFecha(
                                item.fecha
                              )}

                            </TdPDF>


                            <TdPDF>

                              {
                                item.explosivo
                              }

                            </TdPDF>


                            <TdPDF>

                              {
                                item.lote
                              }

                            </TdPDF>


                            <TdPDF>

                              {numero(
                                item.stock_sistema,
                                2
                              )}

                              {" "}

                              {
                                item.unidad
                              }

                            </TdPDF>


                            <TdPDF>

                              {numero(
                                item.stock_fisico,
                                2
                              )}

                              {" "}

                              {
                                item.unidad
                              }

                            </TdPDF>


                            <TdPDF>

                              {numero(
                                item.diferencia,
                                2
                              )}

                              {" "}

                              {
                                item.unidad
                              }

                            </TdPDF>


                            <TdPDF>

                              {
                                item.estado
                              }

                            </TdPDF>

                          </tr>

                        )
                      )}

                  </tbody>

                </table>


                <h2
                  style={{
                    fontWeight: 600,
                    fontSize:
                      "19px",
                    marginTop:
                      "32px",
                    marginBottom:
                      "14px",
                  }}
                >
                  6. Observaciones
                </h2>


                <ul
                  style={{
                    paddingLeft:
                      "20px",
                    fontSize:
                      "13px",
                    lineHeight:
                      1.7,
                    color:
                      "#3d4b5c",
                  }}
                >

                  {reporte
                    .observaciones
                    .map(
                      (
                        observacion,
                        index
                      ) => (

                        <li
                          key={
                            index
                          }
                          style={{
                            marginBottom:
                              "8px",
                          }}
                        >

                          {
                            observacion
                          }

                        </li>

                      )
                    )}

                </ul>


                <div
                  style={{
                    marginTop:
                      "35px",
                    paddingTop:
                      "15px",
                    borderTop:
                      "1px solid #d1d5db",
                    fontSize:
                      "11px",
                    color:
                      "#5c6b7e",
                  }}
                >

                  Documento generado automáticamente por MineBlast Control.

                  <br />

                  Cifras de prueba: no corresponden a costos reales de la faena.

                </div>

              </div>

            </div>

          </>

        )}

        </>)}

      </section>

    </main>
  );
}


function KpiReporte({
  titulo,
  valor,
}: {
  titulo: string;
  valor: string;
}) {
  return (

    <article className="metric">
      <p className="metric-label">
        {titulo}
      </p>
      <p className="metric-value text-[1.4rem]">
        {valor}
      </p>
    </article>

  );
}


function MiniKpi({
  titulo,
  valor,
}: {
  titulo: string;
  valor: string;
}) {
  return (

    <div className="metric px-4 py-3.5">
      <p className="metric-label">
        {titulo}
      </p>
      <p className="metric-value mt-1.5 text-xl">
        {valor}
      </p>
    </div>

  );
}


function Panel({
  titulo,
  subtitulo,
  children,
}: {
  titulo: string;
  subtitulo: string;
  children: React.ReactNode;
}) {
  return (

    <section className="panel overflow-hidden">
      <div className="panel-head">
        <div>
          <h3 className="panel-title">
            {titulo}
          </h3>
          <p className="panel-subtitle">
            {subtitulo}
          </p>
        </div>
      </div>
      <div className="p-5">
        {children}
      </div>

    </section>

  );
}


function Badge({
  texto,
}: {
  texto: string;
}) {
  const valor =
    texto.toUpperCase();


  if (
    valor === "FALTANTE"
  ) {
    return (

      <span className="badge badge-warn">
        Faltante
      </span>

    );
  }


  if (
    valor === "SOBRANTE"
  ) {
    return (

      <span className="badge badge-info">
        Sobrante
      </span>

    );
  }


  return (

    <span className="badge badge-ok">

      Sin diferencia

    </span>

  );
}


function BadgeEstado({
  estado,
}: {
  estado: string;
}) {
  if (estado === "AJUSTADA") {
    return (
      <span className="badge badge-info">
        Ajustada
      </span>
    );
  }

  if (estado === "CONCILIADO") {
    return (
      <span className="badge badge-ok">
        Conciliado
      </span>
    );
  }

  return (
    <span className="badge badge-neutral">
      {estado
        ? estado.charAt(0) + estado.slice(1).toLowerCase()
        : "-"}
    </span>
  );
}

function SinDatos() {
  return (

    <div className="flex h-[360px] items-center justify-center text-sm text-muted">
      No existen datos para el período seleccionado.
    </div>

  );
}


function KpiPDF({
  titulo,
  valor,
}: {
  titulo: string;
  valor: string;
}) {
  return (

    <div
      style={{
        border:
          "1px solid #d1d5db",

        borderRadius:
          "6px",

        padding:
          "14px",

        background:
          "#f6f8fa",
      }}
    >

      <div
        style={{
          fontSize:
            "11px",

          color:
            "#5c6b7e",

          textTransform:
            "uppercase",

          letterSpacing:
            "0.6px",
        }}
      >
        {titulo}
      </div>


      <div
        style={{
          marginTop:
            "7px",

          fontSize:
            "18px",

          fontWeight:
            700,

          color:
            "#101c2b",
        }}
      >
        {valor}
      </div>

    </div>

  );
}


const tablaPDF:
  React.CSSProperties = {
    width: "100%",

    borderCollapse:
      "collapse",

    fontSize:
      "12px",

    color:
      "#101c2b",
  };


function ThPDF({
  children,
}: {
  children: React.ReactNode;
}) {
  return (

    <th
      style={{
        padding:
          "10px",

        textAlign:
          "left",

        background:
          "#e1e6eb",

        border:
          "1px solid #d1d5db",

        fontWeight:
          700,
      }}
    >
      {children}
    </th>

  );
}


function TdPDF({
  children,
}: {
  children: React.ReactNode;
}) {
  return (

    <td
      style={{
        padding:
          "9px",

        border:
          "1px solid #e5e7eb",

        verticalAlign:
          "top",
      }}
    >
      {children}
    </td>

  );
}


function TrPDF({
  nombre,
  valor,
}: {
  nombre: string;
  valor: string;
}) {
  return (

    <tr>

      <TdPDF>
        {nombre}
      </TdPDF>

      <TdPDF>
        {valor}
      </TdPDF>

    </tr>

  );
}


function GraficoConsumoPDF({
  datos,
}: {
  datos: ConsumoExplosivo[];
}) {
  if (
    datos.length === 0
  ) {
    return (

      <div
        style={{
          padding:
            "25px",

          border:
            "1px solid #e5e7eb",

          borderRadius:
            "6px",

          color:
            "#5c6b7e",

          fontSize:
            "12px",

          textAlign:
            "center",
        }}
      >
        No existen datos de consumo para graficar.
      </div>

    );
  }


  const maximo =
    Math.max(
      ...datos.map(
        (item) =>
          Number(
            item.cantidad_total
          ) || 0
      ),
      1
    );


  return (

    <div
      style={{
        border:
          "1px solid #e5e7eb",

        borderRadius:
          "8px",

        background:
          "#ffffff",

        padding:
          "20px",

        marginBottom:
          "30px",
      }}
    >

      {datos.map(
        (
          item,
          index
        ) => {

          const cantidad =
            Number(
              item.cantidad_total
            ) || 0;


          const porcentaje =
            (
              cantidad /
              maximo
            ) *
            100;


          return (

            <div
              key={`${item.explosivo}-${index}`}
              style={{
                marginBottom:
                  index ===
                  datos.length - 1
                    ? "0"
                    : "15px",
              }}
            >

              <div
                style={{
                  display:
                    "flex",

                  justifyContent:
                    "space-between",

                  alignItems:
                    "center",

                  marginBottom:
                    "6px",

                  gap:
                    "20px",
                }}
              >

                <span
                  style={{
                    fontSize:
                      "11px",

                    fontWeight:
                      600,

                    color:
                      "#3d4b5c",

                    maxWidth:
                      "70%",
                  }}
                >
                  {
                    item.explosivo
                  }
                </span>


                <span
                  style={{
                    fontSize:
                      "11px",

                    fontWeight:
                      700,

                    color:
                      "#101c2b",

                    whiteSpace:
                      "nowrap",
                  }}
                >
                  {numero(
                    cantidad,
                    2
                  )}
                </span>

              </div>


              <div
                style={{
                  width:
                    "100%",

                  height:
                    "15px",

                  borderRadius:
                    "4px",

                  background:
                    "#e1e6eb",

                  overflow:
                    "hidden",
                }}
              >

                <div
                  style={{
                    height:
                      "100%",

                    width: `${Math.max(
                      porcentaje,
                      1
                    )}%`,

                    background:
                      "#e0661a",

                    borderRadius:
                      "4px",
                  }}
                />

              </div>

            </div>

          );
        }
      )}

    </div>

  );
}