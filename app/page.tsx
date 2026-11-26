"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  Coins,
  DatabaseZap,
  Filter,
  Info,
  Mountain,
  RotateCcw,
  Scale,
  Target,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { AvisoDW, type EstadoDW } from "@/components/AvisoDW";
import { textoOrigen, type OrigenDatos } from "@/lib/origen-datos";
import { useSesion } from "@/components/SesionContext";
import {
  categoriaTick,
  COLOR_GRAFICO,
  ejeTick,
  tooltipContenido,
  tooltipCursor,
  tooltipEtiqueta,
  tooltipItem,
} from "@/lib/graficos";
import { useAlMontar } from "@/lib/al-montar";

/* ------------------------------------------------------------------ */
/* Tipos de las respuestas de la API                                    */
/* ------------------------------------------------------------------ */

type Resumen = {
  metros_avance: number;
  disparos: number;
  toneladas: number;
  viajes: number;
  consumo_total: number;
  registros_consumo: number;
  costo_total_explosivos: number;
  costo_por_metro: number | null;
  costo_por_tonelada: number | null;
  consumo_equivalente_total: number;
  consumo_equivalente_por_metro: number | null;
  consumo_equivalente_por_tonelada: number | null;
};

type Mensual = { numero_mes: number; mes: string; avance_metros: number };
type Explosivo = { explosivo: string; cantidad_total: number };

type ResumenConciliacion = {
  conciliaciones_realizadas: number;
  conciliaciones_sin_diferencia: number;
  conciliaciones_con_diferencia: number;
  faltantes: number;
  sobrantes: number;
  diferencia_absoluta_total: number;
  porcentaje_conciliacion_correcta: number;
};

type ConciliacionMensual = {
  numero_mes: number;
  mes: string;
  etiqueta_mes?: string;
  conciliaciones_con_faltante: number;
  conciliaciones_con_sobrante: number;
  porcentaje_conciliacion_correcta: number;
};

type UltimaConciliacion = {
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

type Filtros = {
  sectores: { sector: string }[];
  labores: { sector: string | null; labor: string; nivel: string | null }[];
  turnos: { turno: string }[];
};


const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const ANIOS = ["2026", "2025", "2024", "2023", "2022"];

/* ------------------------------------------------------------------ */
/* Formato                                                              */
/* ------------------------------------------------------------------ */

function numero(valor: number | null | undefined, decimales = 0) {
  if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return "—";
  return new Intl.NumberFormat("es-CL", { minimumFractionDigits: decimales, maximumFractionDigits: decimales }).format(Number(valor));
}

function dinero(valor: number | null | undefined) {
  if (valor === null || valor === undefined) return "—";
  return new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(Number(valor));
}

function compacto(valor: number) {
  return new Intl.NumberFormat("es-CL", { notation: "compact", maximumFractionDigits: 1 }).format(valor);
}

/* ------------------------------------------------------------------ */

export default function PanelEjecutivo() {
  const sesion = useSesion();

  const [anio, setAnio] = useState("2026");
  const [mes, setMes] = useState("");
  const [sector, setSector] = useState("");
  const [labor, setLabor] = useState("");
  const [turno, setTurno] = useState("");

  const [estado, setEstado] = useState<EstadoDW | null>(null);
  const [filtros, setFiltros] = useState<Filtros>({ sectores: [], labores: [], turnos: [] });
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [mensual, setMensual] = useState<Mensual[]>([]);
  const [explosivos, setExplosivos] = useState<Explosivo[]>([]);
  const [origen, setOrigen] = useState<OrigenDatos | null>(null);
  const [conc, setConc] = useState<ResumenConciliacion | null>(null);
  const [concMensual, setConcMensual] = useState<ConciliacionMensual[]>([]);
  const [ultimas, setUltimas] = useState<UltimaConciliacion[]>([]);

  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  /* 1. Estado del Data Warehouse (un solo aviso si no está disponible). */
  const verificar = useCallback(async (forzar = false) => {
    setEstado(null);
    try {
      const r = await fetch(`/api/analytics/estado${forzar ? "?reintentar=1" : ""}`, { cache: "no-store" });
      setEstado(await r.json());
    } catch {
      setEstado({ disponible: false, mensaje: "Sin conexión con el servidor de la aplicación.", ayuda: "Revisa la red." });
    }
  }, []);

  useAlMontar(() => verificar());

  /* 2. Opciones de filtros. */
  useEffect(() => {
    if (!estado?.disponible) return;
    fetch("/api/dashboard/filtros", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setFiltros({ sectores: j.sectores ?? [], labores: j.labores ?? [], turnos: j.turnos ?? [] }))
      .catch(() => {});
  }, [estado?.disponible]);

  /* 3. Indicadores, gráficos y conciliación para los filtros elegidos. */
  useEffect(() => {
    if (!estado?.disponible) return;
    let activo = true;

    async function cargar() {
      setCargando(true);
      setError("");
      const p = new URLSearchParams({ anio });
      if (mes) p.set("mes", mes);
      const pc = new URLSearchParams(p);
      if (sector) p.set("sector", sector);
      if (labor) p.set("labor", labor);
      if (turno) p.set("turno", turno);

      try {
        const [rd, rc] = await Promise.all([
          fetch(`/api/dashboard/filtrado?${p}`, { cache: "no-store" }),
          fetch(`/api/dashboard/conciliacion?${pc}`, { cache: "no-store" }),
        ]);
        const [jd, jc] = await Promise.all([rd.json(), rc.json()]);
        if (!activo) return;
        if (!rd.ok) throw new Error(jd.detalle ?? jd.error);
        setResumen(jd.resumen ?? null);
        setMensual(jd.mensual ?? []);
        setExplosivos(jd.explosivos ?? []);
        setOrigen(jd.origen_datos ?? null);
        if (rc.ok) {
          setConc(jc.resumen ?? null);
          setConcMensual(jc.mensual ?? []);
          setUltimas(jc.ultimas ?? []);
        }
      } catch (e) {
        if (activo) setError(e instanceof Error ? e.message : "No fue posible cargar los indicadores.");
      } finally {
        if (activo) setCargando(false);
      }
    }

    cargar();
    return () => {
      activo = false;
    };
  }, [estado?.disponible, anio, mes, sector, labor, turno]);

  const laboresVisibles = useMemo(
    () => filtros.labores.filter((l) => !sector || (l.sector ?? "").toUpperCase() === sector.toUpperCase()),
    [filtros.labores, sector]
  );

  const periodo = `${mes ? MESES[Number(mes) - 1] + " " : ""}${anio}`;
  const ambito = [sector, labor, turno && `Turno ${turno}`].filter(Boolean).join(" · ") || "Todos los sectores";

  /* Variación del avance frente al mes anterior (solo con un mes elegido). */
  const variacionAvance = useMemo(() => {
    if (!mes) return null;
    const actual = mensual.find((m) => m.numero_mes === Number(mes))?.avance_metros;
    const previo = mensual.find((m) => m.numero_mes === Number(mes) - 1)?.avance_metros;
    if (!actual || !previo) return null;
    return ((actual - previo) / previo) * 100;
  }, [mensual, mes]);

  const nombre = sesion?.nombre?.split(" ")[0];

  function limpiar() {
    setMes("");
    setSector("");
    setLabor("");
    setTurno("");
  }

  return (
    <main className="page">
      {/* Encabezado */}
      <section className="hero mb-6 px-7 py-8 sm:px-9">
        <div className="relative z-10 flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <p className="text-sm font-medium text-brass">{nombre ? `Hola, ${nombre}` : "Panel ejecutivo"}</p>
            <h1 className="mt-1 text-[1.9rem] font-semibold leading-tight tracking-tight text-white">Bienvenido a MineBlast Control</h1>
            <p className="mt-2 text-[15px] text-ink-2">
              Control y análisis del uso de explosivos · <span className="font-medium text-white">{periodo}</span> · {ambito}
            </p>
          </div>
          <div className="hidden text-right md:block">
            <p className="lema">
              Operación segura
              <br />
              Datos confiables
              <br />
              Trazabilidad por lote
            </p>
            <span className="ml-auto mt-2 block h-0.5 w-8 bg-brass" />
          </div>
        </div>
      </section>

      {/* Filtros */}
      <section className="panel mb-6">
        <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto]">
          <Selector etiqueta="Año" valor={anio} onCambio={setAnio} opciones={ANIOS.map((a) => [a, a])} />
          <Selector etiqueta="Mes" valor={mes} onCambio={setMes} opciones={[["", "Todos los meses"], ...MESES.map((m, i) => [String(i + 1), m] as [string, string])]} />
          <Selector
            etiqueta="Sector"
            valor={sector}
            onCambio={(v) => {
              setSector(v);
              setLabor("");
            }}
            opciones={[["", "Todos los sectores"], ...filtros.sectores.map((s) => [s.sector, s.sector] as [string, string])]}
          />
          <Selector
            etiqueta="Labor"
            valor={labor}
            onCambio={setLabor}
            opciones={[["", "Todas las labores"], ...laboresVisibles.map((l) => [l.labor, `${l.labor}${l.nivel ? ` · N${l.nivel}` : ""}`] as [string, string])]}
          />
          <Selector etiqueta="Turno" valor={turno} onCambio={setTurno} opciones={[["", "Todos los turnos"], ...filtros.turnos.map((t) => [t.turno, t.turno] as [string, string])]} />
          <div className="flex items-end">
            <button type="button" onClick={limpiar} className="btn btn-ghost w-full">
              <RotateCcw size={15} /> Limpiar
            </button>
          </div>
        </div>
      </section>

      {/* Data Warehouse no disponible */}
      {estado && !estado.disponible && <AvisoDW estado={estado} onReintentar={() => verificar(true)} />}
      {!estado && <EsqueletoPanel />}

      {estado?.disponible && (
        <>
          {error && (
            <div role="alert" className="notice notice-danger mb-6">
              <AlertTriangle size={17} className="mt-0.5 shrink-0" />
              <span>No fue posible cargar los indicadores: {error}</span>
            </div>
          )}

          {/* Origen y fuente de los datos del período (sintético u operacional) */}
          {origen && (
            <div
              role="status"
              className={`notice mb-6 ${origen.clasificacion === "OPERACIONAL" ? "notice-info" : "notice-warn"}`}
            >
              <Info size={17} className="mt-0.5 shrink-0" />
              <div className="text-sm">
                <p className="font-medium">{textoOrigen(origen)}</p>
                <p className="mt-1 text-muted">
                  Avance y producción: {origen.avance_produccion}. Fuente: {origen.fuente}. Consultado:{" "}
                  {new Date(origen.consultado_en).toLocaleString("es-CL")}
                </p>
              </div>
            </div>
          )}

          {/* Indicadores principales */}
          <section aria-label="Indicadores principales" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <TarjetaKpi
              icono={Target}
              titulo="Avance total"
              valor={`${numero(resumen?.metros_avance, 1)} m`}
              detalle={`${numero(resumen?.disparos)} disparos`}
              variacion={variacionAvance}
              cargando={cargando}
            />
            <TarjetaKpi
              icono={Mountain}
              titulo="Toneladas extraídas"
              valor={`${numero(resumen?.toneladas, 1)} t`}
              detalle={`${numero(resumen?.viajes)} viajes`}
              cargando={cargando}
            />
            <TarjetaKpi
              icono={Coins}
              titulo="Costo de explosivos"
              valor={dinero(resumen?.costo_total_explosivos)}
              detalle={`${dinero(resumen?.costo_por_metro)} por metro`}
              cargando={cargando}
              nota="Precio de ejemplo"
            />
            <TarjetaKpi
              icono={Boxes}
              titulo="Consumo equivalente"
              valor={`${numero(resumen?.consumo_equivalente_total, 1)} u. eq.`}
              detalle={`${numero(resumen?.consumo_equivalente_por_metro, 2)} unidades equivalentes por metro`}
              cargando={cargando}
              nota="Factor de ejemplo"
            />
          </section>

          <section aria-label="Indicadores de eficiencia" className="metric-grid mt-4 grid-cols-2 lg:grid-cols-4">
            <Metrica titulo="Costo por tonelada" valor={dinero(resumen?.costo_por_tonelada)} cargando={cargando} />
            <Metrica titulo="Unidades equivalentes por tonelada" valor={numero(resumen?.consumo_equivalente_por_tonelada, 3)} cargando={cargando} />
            <Metrica titulo="Líneas de consumo" valor={numero(resumen?.registros_consumo)} cargando={cargando} />
            <Metrica
              titulo="Consumo registrado"
              valor={numero(resumen?.consumo_total)}
              nota="Suma de kg, unidades y metros: solo sirve para revisar que no falten registros"
              cargando={cargando}
            />
          </section>

          {/* Gráficos */}
          <section className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Panel titulo="Avance mensual" subtitulo={`Metros de avance · ${anio}`} icono={Target}>
              <div className="h-[280px]">
                {mensual.length === 0 ? (
                  <SinDatos cargando={cargando} />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={mensual} margin={{ top: 10, right: 12, left: -8, bottom: 0 }}>
                      <defs>
                        <linearGradient id="relleno" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={COLOR_GRAFICO.serie1} stopOpacity={0.45} />
                          <stop offset="100%" stopColor={COLOR_GRAFICO.serie1} stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke={COLOR_GRAFICO.grilla} vertical={false} />
                      <XAxis dataKey="mes" tickFormatter={(m: string) => m.slice(0, 3)} tick={ejeTick} axisLine={false} tickLine={false} />
                      <YAxis tick={ejeTick} axisLine={false} tickLine={false} width={48} />
                      <Tooltip
                        contentStyle={tooltipContenido}
                        labelStyle={tooltipEtiqueta}
                        itemStyle={tooltipItem}
                        cursor={{ stroke: COLOR_GRAFICO.serie1, strokeOpacity: 0.4 }}
                        formatter={(v) => [`${numero(Number(v), 1)} m`, "Avance"]}
                      />
                      <Area
                        type="monotone"
                        dataKey="avance_metros"
                        stroke={COLOR_GRAFICO.serie1}
                        strokeWidth={2.4}
                        fill="url(#relleno)"
                        dot={{ r: 3.5, fill: COLOR_GRAFICO.serie1, stroke: COLOR_GRAFICO.superficie, strokeWidth: 2 }}
                        activeDot={{ r: 5.5 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Panel>

            <Panel titulo="Consumo por explosivo" subtitulo={`Productos con mayor consumo · ${periodo}`} icono={Boxes}>
              <div className="h-[280px]">
                {explosivos.length === 0 ? (
                  <SinDatos cargando={cargando} />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={explosivos.slice(0, 8)} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke={COLOR_GRAFICO.grilla} horizontal={false} />
                      <XAxis type="number" tick={ejeTick} axisLine={false} tickLine={false} tickFormatter={compacto} />
                      <YAxis type="category" dataKey="explosivo" width={128} tick={categoriaTick} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={tooltipContenido} labelStyle={tooltipEtiqueta} itemStyle={tooltipItem} cursor={tooltipCursor} formatter={(v) => [numero(Number(v)), "Cantidad (en su unidad)"]} />
                      <Bar dataKey="cantidad_total" radius={[0, 5, 5, 0]} barSize={16}>
                        {explosivos.slice(0, 8).map((_, i) => (
                          <Cell key={i} fill={COLOR_GRAFICO.serie1} fillOpacity={1 - i * 0.09} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Panel>
          </section>

          {/* Conciliación */}
          <section className="mt-10">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="section-title">Conciliación física vs. sistema</h2>
                <p className="mt-1 text-sm text-muted">Conteos del polvorín comparados con el saldo registrado · {periodo}</p>
              </div>
            </div>

            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
              <Panel titulo="Resultado de conciliaciones" subtitulo="Conteos sin diferencia frente al total" icono={Scale}>
                <div className="flex flex-col items-center gap-6 sm:flex-row">
                  <div className="relative h-[190px] w-[190px] shrink-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={[
                            { nombre: "Sin diferencia", valor: conc?.conciliaciones_sin_diferencia ?? 0 },
                            { nombre: "Faltante", valor: conc?.faltantes ?? 0 },
                            { nombre: "Sobrante", valor: conc?.sobrantes ?? 0 },
                          ]}
                          dataKey="valor"
                          nameKey="nombre"
                          innerRadius={64}
                          outerRadius={88}
                          paddingAngle={2}
                          stroke="none"
                        >
                          <Cell fill={COLOR_GRAFICO.serie1} />
                          <Cell fill="#f2665c" />
                          <Cell fill={COLOR_GRAFICO.serie2} />
                        </Pie>
                        <Tooltip contentStyle={tooltipContenido} itemStyle={tooltipItem} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-2xl font-semibold text-white tnum">{numero(conc?.porcentaje_conciliacion_correcta, 1)}%</span>
                      <span className="text-xs text-muted">correctas</span>
                    </div>
                  </div>
                  <dl className="grid w-full grid-cols-2 gap-x-6 gap-y-4 text-sm">
                    <Dato color={COLOR_GRAFICO.serie1} titulo="Sin diferencia" valor={numero(conc?.conciliaciones_sin_diferencia)} />
                    <Dato color="#f2665c" titulo="Faltantes" valor={numero(conc?.faltantes)} />
                    <Dato color={COLOR_GRAFICO.serie2} titulo="Sobrantes" valor={numero(conc?.sobrantes)} />
                    <Dato titulo="Total conteos" valor={numero(conc?.conciliaciones_realizadas)} />
                    <div className="col-span-2 rounded-lg border border-line bg-sunken px-4 py-3">
                      <dt className="text-xs text-muted">Diferencia absoluta acumulada</dt>
                      <dd className="mt-1 text-lg font-semibold text-white tnum">{numero(conc?.diferencia_absoluta_total, 2)}</dd>
                    </div>
                  </dl>
                </div>
              </Panel>

              <Panel titulo="Diferencias por mes" subtitulo="Conciliaciones con faltante y con sobrante" icono={AlertTriangle}>
                <div className="h-[230px]">
                  {concMensual.length === 0 ? (
                    <SinDatos cargando={cargando} />
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={concMensual} margin={{ top: 10, right: 8, left: -20, bottom: 0 }}>
                        <CartesianGrid stroke={COLOR_GRAFICO.grilla} vertical={false} />
                        <XAxis dataKey="mes" tickFormatter={(m: string) => m.slice(0, 3)} tick={ejeTick} axisLine={false} tickLine={false} />
                        <YAxis allowDecimals={false} tick={ejeTick} axisLine={false} tickLine={false} />
                        <Tooltip contentStyle={tooltipContenido} labelStyle={tooltipEtiqueta} itemStyle={tooltipItem} cursor={tooltipCursor} />
                        <Bar dataKey="conciliaciones_con_faltante" name="Faltantes" fill="#f2665c" radius={[4, 4, 0, 0]} barSize={12} />
                        <Bar dataKey="conciliaciones_con_sobrante" name="Sobrantes" fill={COLOR_GRAFICO.serie2} radius={[4, 4, 0, 0]} barSize={12} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>
                <div className="mt-3 flex gap-5 text-xs text-muted">
                  <span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-sm bg-[#f2665c]" /> Faltantes</span>
                  <span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR_GRAFICO.serie2 }} /> Sobrantes</span>
                </div>
              </Panel>
            </div>

            <section className="panel mt-6 overflow-hidden">
              <div className="panel-head">
                <div className="flex items-center gap-3">
                  <span className="kpi-icono h-9 w-9"><Scale size={16} /></span>
                  <div>
                    <h3 className="panel-title">Últimas conciliaciones</h3>
                    <p className="panel-subtitle">Detalle por explosivo y lote</p>
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Explosivo</th>
                      <th>Lote</th>
                      <th className="text-right">Sistema</th>
                      <th className="text-right">Físico</th>
                      <th className="text-right">Diferencia</th>
                      <th>Resultado</th>
                      <th>Estado</th>
                      <th>Responsable</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ultimas.map((u, i) => (
                      <tr key={`${u.lote}-${i}`}>
                        <td className="tnum">{u.fecha ?? "—"}</td>
                        <td className="font-medium text-ink">
                          <span className="mr-2 inline-block h-4 w-[3px] translate-y-0.5 rounded bg-brass" />
                          {u.explosivo}
                        </td>
                        <td className="font-mono text-[13px]">{u.lote}</td>
                        <td className="text-right tnum">{numero(u.stock_sistema, 2)} {u.unidad}</td>
                        <td className="text-right tnum">{numero(u.stock_fisico, 2)} {u.unidad}</td>
                        <td className={`text-right font-semibold tnum ${u.diferencia < 0 ? "text-danger" : u.diferencia > 0 ? "text-info" : "text-ink"}`}>
                          {u.diferencia > 0 ? "+" : ""}
                          {numero(u.diferencia, 2)} {u.unidad}
                        </td>
                        <td>
                          {u.diferencia === 0 ? (
                            <span className="badge badge-ok"><CheckCircle2 size={12} /> Sin diferencia</span>
                          ) : u.diferencia < 0 ? (
                            <span className="badge badge-danger"><ArrowDownRight size={12} /> Faltante</span>
                          ) : (
                            <span className="badge badge-info"><ArrowUpRight size={12} /> Sobrante</span>
                          )}
                        </td>
                        <td>
                          <span className="flex items-center gap-2 text-[13px]">
                            <i className={`h-2 w-2 rounded-full ${u.estado === "AJUSTADA" ? "bg-info" : u.estado === "CONCILIADO" ? "bg-ok" : "bg-warn"}`} />
                            {u.estado.charAt(0) + u.estado.slice(1).toLowerCase()}
                          </span>
                        </td>
                        <td>{u.responsable}</td>
                      </tr>
                    ))}
                    {ultimas.length === 0 && (
                      <tr>
                        <td colSpan={9} className="table-empty">{cargando ? "Cargando…" : "Sin conciliaciones en el período."}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </section>

          <p className="mt-8 flex items-start gap-2 text-xs leading-5 text-faint">
            <DatabaseZap size={14} className="mt-0.5 shrink-0" />
            Cifras de prueba: los precios y los factores de equivalencia son valores de ejemplo y no representan costos reales de Holesteck ni de Pucobre.
          </p>
        </>
      )}
    </main>
  );
}

/* ------------------------------------------------------------------ */
/* Componentes                                                          */
/* ------------------------------------------------------------------ */

function Selector({
  etiqueta,
  valor,
  onCambio,
  opciones,
}: {
  etiqueta: string;
  valor: string;
  onCambio: (v: string) => void;
  opciones: [string, string][];
}) {
  return (
    <label className="block">
      <span className="field-label flex items-center gap-1.5">
        {etiqueta === "Año" && <Filter size={12} className="text-brass" />}
        {etiqueta}
      </span>
      <select value={valor} onChange={(e) => onCambio(e.target.value)} className="mine-select h-10">
        {opciones.map(([v, t]) => (
          <option key={v || "todos"} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}

function TarjetaKpi({
  icono: Icono,
  titulo,
  valor,
  detalle,
  variacion,
  nota,
  cargando,
}: {
  icono: typeof Target;
  titulo: string;
  valor: string;
  detalle: string;
  variacion?: number | null;
  nota?: string;
  cargando: boolean;
}) {
  return (
    <article className="tarjeta flex gap-4 p-5">
      <span className="kpi-icono">
        <Icono size={21} strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center justify-between gap-2 text-sm text-ink-2">
          {titulo}
          {nota && <span className="rounded-full bg-sunken px-2 py-0.5 text-[10px] font-medium text-faint">{nota}</span>}
        </p>
        <p className={`mt-1.5 break-words text-[1.6rem] font-semibold leading-tight tracking-tight text-white tnum ${cargando ? "animate-pulse opacity-50" : ""}`}>
          {cargando ? "…" : <ValorConUnidad valor={valor} />}
        </p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
          {variacion !== undefined && variacion !== null && !cargando && (
            <span className={`flex items-center font-semibold ${variacion >= 0 ? "text-ok" : "text-danger"}`}>
              {variacion >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
              {numero(Math.abs(variacion), 1)}%
            </span>
          )}
          {variacion !== undefined && variacion !== null && !cargando && <span>vs. mes anterior ·</span>}
          {!cargando && detalle}
        </p>
      </div>
    </article>
  );
}

/* Muestra la unidad final («m», «t», «UEV») más pequeña que la cifra. */
function ValorConUnidad({ valor }: { valor: string }) {
  const m = valor.match(/^(.*\d)\s+([A-Za-zÁÉÍÓÚáéíóú][A-Za-zÁÉÍÓÚáéíóú. ]*)$/);
  if (!m) return <>{valor}</>;
  return (
    <>
      {m[1]}
      <span className="ml-1 text-base font-medium text-ink-2">{m[2]}</span>
    </>
  );
}

function Metrica({ titulo, valor, nota, cargando }: { titulo: string; valor: string; nota?: string; cargando: boolean }) {
  return (
    <div className="metric" title={nota}>
      <p className="metric-label">{titulo}</p>
      <p className={`metric-value ${cargando ? "animate-pulse opacity-50" : ""}`}>{cargando ? "…" : valor}</p>
      {nota && <p className="mt-1 text-[11px] leading-4 text-faint">{nota}</p>}
    </div>
  );
}

function Panel({ titulo, subtitulo, icono: Icono, children }: { titulo: string; subtitulo: string; icono: typeof Target; children: React.ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <div className="flex items-center gap-3">
          <span className="kpi-icono h-9 w-9">
            <Icono size={16} />
          </span>
          <div>
            <h3 className="panel-title">{titulo}</h3>
            <p className="panel-subtitle">{subtitulo}</p>
          </div>
        </div>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function Dato({ titulo, valor, color }: { titulo: string; valor: string; color?: string }) {
  return (
    <div>
      <dt className="flex items-center gap-2 text-xs text-muted">
        {color && <i className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />}
        {titulo}
      </dt>
      <dd className="mt-1 text-lg font-semibold text-white tnum">{valor}</dd>
    </div>
  );
}

function SinDatos({ cargando }: { cargando: boolean }) {
  return (
    <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-line text-sm text-muted">
      {cargando ? "Cargando datos…" : "Sin datos para los filtros seleccionados."}
    </div>
  );
}

function EsqueletoPanel() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="tarjeta h-[118px] animate-pulse" />
      ))}
    </div>
  );
}
