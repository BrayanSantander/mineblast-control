"use client";

import { fechaLocalISO } from "@/lib/fechas";
import { detalleLegible, nombreAccion, nombreEntidad } from "@/lib/textos";
import { useCallback, useState } from "react";
import { Download, Filter, History, RefreshCw, RotateCcw, ShieldCheck } from "lucide-react";
import { useAlMontar } from "@/lib/al-montar";

type Evento = {
  id: number;
  fecha: string;
  usuario: string | null;
  accion: string;
  entidad: string;
  registro_id: number | null;
  detalle: string | null;
};

type Filtros = { usuarios: { usuario: string }[]; acciones: { accion: string }[]; entidades: { entidad: string }[] };

const filtrosVacios = { usuario: "", accion: "", entidad: "", desde: "", hasta: "", texto: "" };

/* Clasificación visual de las acciones registradas. */
function tonoAccion(accion: string) {
  if (/FALLIDO|DENEGADO|BLOQUE|DESACTIVAR/.test(accion)) return "badge-danger";
  if (/AJUSTE|RESTABLECER|CAMBIO_PASSWORD|ROL|ACTUALIZAR_USUARIO/.test(accion)) return "badge-warn";
  if (/LOGIN|LOGOUT|SINCRONIZACION/.test(accion)) return "badge-info";
  return "badge-neutral";
}

function fechaLocal(valor: string) {
  const d = new Date(valor.includes("T") ? valor : valor.replace(" ", "T") + "Z");
  return new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "medium" }).format(d);
}

export default function AuditoriaPage() {
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [total, setTotal] = useState(0);
  const [opciones, setOpciones] = useState<Filtros>({ usuarios: [], acciones: [], entidades: [] });
  const [filtros, setFiltros] = useState(filtrosVacios);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  const cargar = useCallback(async (f: typeof filtrosVacios) => {
    setCargando(true);
    setError("");
    try {
      const params = new URLSearchParams();
      Object.entries(f).forEach(([k, v]) => v && params.set(k, v));
      const r = await fetch(`/api/auditoria?${params}`, { cache: "no-store" });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error);
      setEventos(json.datos ?? []);
      setTotal(json.total ?? 0);
      setOpciones(json.filtros);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No fue posible cargar la auditoría.");
    } finally {
      setCargando(false);
    }
  }, []);

  useAlMontar(() => cargar(filtrosVacios));

  function exportarCsv() {
    const filas = [["N.º", "Fecha y hora", "Usuario", "Acción", "Sobre", "Registro", "Detalle"]].concat(
      eventos.map((e) => [String(e.id), fechaLocal(e.fecha), e.usuario ?? "", nombreAccion(e.accion), nombreEntidad(e.entidad), e.registro_id === null ? "" : String(e.registro_id), detalleLegible(e.detalle)])
    );
    // Inyección de fórmulas (OWASP «CSV injection»): una celda que empieza con = + - @ se neutraliza con un apóstrofo.
    const celda = (c: string) => `"${(/^[=+\-@\t\r]/.test(c) ? "'" + c : c).replace(/"/g, '""')}"`;
    const csv = filas.map((f) => f.map(celda).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `auditoria-mineblast-${fechaLocalISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const [integridad, setIntegridad] = useState<string>("");

  async function verificarIntegridad() {
    setIntegridad("Verificando…");
    try {
      const r = await fetch("/api/auditoria/verificar", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "No fue posible verificar.");
      setIntegridad(
        j.integra
          ? `Íntegra: ${j.sellados} eventos sellados y encadenados${j.sin_sello ? ` (${j.sin_sello} anteriores al sellado)` : ""}.`
          : `¡Alterada! ${j.alterados.length} eventos modificados, ${j.fuera_de_cadena.length} fuera de la cadena, ${j.enlaces_rotos} enlaces rotos. Avise al administrador.`
      );
    } catch (e) {
      setIntegridad(e instanceof Error ? e.message : "No fue posible verificar.");
    }
  }

  const set = (k: keyof typeof filtrosVacios) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFiltros((f) => ({ ...f, [k]: e.target.value }));

  return (
    <main className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Auditoría</h1>
          <p className="page-subtitle">
            Registro de todo lo que ocurre en el sistema: ingresos, movimientos de inventario, ajustes, envíos a la central y cambios de cuentas. Nadie puede modificar ni borrar estos registros.
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => cargar(filtros)} disabled={cargando} className="btn btn-secondary">
            <RefreshCw size={16} className={cargando ? "animate-spin" : ""} /> Actualizar
          </button>
          <button type="button" onClick={exportarCsv} disabled={eventos.length === 0} className="btn btn-secondary">
            <Download size={16} /> Descargar planilla
          </button>
          <button type="button" onClick={verificarIntegridad} className="btn btn-secondary" title="Recalcula los sellos SHA-256 encadenados de todos los eventos">
            <ShieldCheck size={16} /> Verificar integridad
          </button>
        </div>
      </header>
      {integridad && (
        <div role="status" className={`notice ${integridad.startsWith("¡") ? "notice-danger" : "notice-ok"} mb-4`}>
          <ShieldCheck size={17} className="mt-0.5 shrink-0" />
          <span>{integridad}</span>
        </div>
      )}

      <section className="panel mb-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            cargar(filtros);
          }}
          className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-6"
        >
          <label className="block">
            <span className="field-label">Usuario</span>
            <select className="mine-select h-10" value={filtros.usuario} onChange={set("usuario")}>
              <option value="">Todos</option>
              {opciones.usuarios.map((u) => <option key={u.usuario} value={u.usuario}>{u.usuario}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="field-label">Acción</span>
            <select className="mine-select h-10" value={filtros.accion} onChange={set("accion")}>
              <option value="">Todas</option>
              {opciones.acciones.map((a) => <option key={a.accion} value={a.accion}>{nombreAccion(a.accion)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="field-label">Sobre</span>
            <select className="mine-select h-10" value={filtros.entidad} onChange={set("entidad")}>
              <option value="">Todas</option>
              {opciones.entidades.map((a) => <option key={a.entidad} value={a.entidad}>{nombreEntidad(a.entidad)}</option>)}
            </select>
          </label>
          <label className="block"><span className="field-label">Desde</span><input type="date" className="field h-10" value={filtros.desde} onChange={set("desde")} /></label>
          <label className="block"><span className="field-label">Hasta</span><input type="date" className="field h-10" value={filtros.hasta} onChange={set("hasta")} /></label>
          <label className="block"><span className="field-label">Texto en detalle</span><input className="field h-10" value={filtros.texto} onChange={set("texto")} placeholder="Ej: lote L-001" /></label>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-6 lg:justify-end">
            <button type="button" className="btn btn-ghost" onClick={() => { setFiltros(filtrosVacios); cargar(filtrosVacios); }}>
              <RotateCcw size={15} /> Limpiar
            </button>
            <button type="submit" className="btn btn-primary"><Filter size={15} /> Aplicar filtros</button>
          </div>
        </form>
      </section>

      {error && <div role="alert" className="notice notice-danger mb-5">{error}</div>}

      <section className="panel overflow-hidden">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Eventos registrados</h2>
            <p className="panel-subtitle">{total} evento(s) para los filtros aplicados; se muestran los 200 más recientes.</p>
          </div>
          <History size={18} className="text-faint" />
        </div>
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Fecha y hora</th>
                <th>Usuario</th>
                <th>Acción</th>
                <th>Sobre</th>
                <th>Detalle</th>
              </tr>
            </thead>
            <tbody>
              {eventos.map((e) => (
                <tr key={e.id}>
                  <td className="tnum whitespace-nowrap text-[13px] text-ink-2">{fechaLocal(e.fecha)}</td>
                  <td className="font-mono text-[13px] text-ink">{e.usuario ?? "—"}</td>
                  <td><span className={`badge ${tonoAccion(e.accion)}`}>{nombreAccion(e.accion)}</span></td>
                  <td className="text-[13px] text-ink-2">{nombreEntidad(e.entidad)}{e.registro_id !== null ? ` n.º ${e.registro_id}` : ""}</td>
                  <td className="max-w-[520px] text-[13px] text-ink-2">{detalleLegible(e.detalle)}</td>
                </tr>
              ))}
              {!cargando && eventos.length === 0 && (
                <tr><td colSpan={5} className="table-empty">No hay eventos para los filtros seleccionados.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
