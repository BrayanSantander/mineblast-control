"use client";

import { useCallback, useEffect, useState } from "react";
import { CloudUpload, TriangleAlert, Trash2, X } from "lucide-react";

import {
  alCambiarCola,
  descartarPendiente,
  enviarPendientes,
  listarPendientes,
  type RegistroPendiente,
} from "@/lib/cola-offline";

/*
 * Indicador de vales capturados sin conexión en esta tablet. Los reenvía
 * al volver la señal (evento «online»), cada minuto y al abrir la app.
 * También registra el service worker que permite abrir la app sin red.
 */
export default function ColaSinConexion({ usuario }: { usuario: string }) {
  const [pendientes, setPendientes] = useState<RegistroPendiente[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const refrescar = useCallback(() => {
    listarPendientes().then(setPendientes).catch(() => setPendientes([]));
  }, []);

  const enviar = useCallback(async () => {
    if (!navigator.onLine) return;
    setEnviando(true);
    try {
      await enviarPendientes(usuario);
    } finally {
      setEnviando(false);
      refrescar();
    }
  }, [usuario, refrescar]);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((e) => console.warn("Service worker no registrado:", e));
    }
  }, []);

  useEffect(() => {
    // Primer intento al abrir la app (fuera del render, en la siguiente vuelta del ciclo de eventos).
    const inicial = window.setTimeout(() => {
      refrescar();
      void enviar();
    }, 0);
    const quitar = alCambiarCola(refrescar);
    const enLinea = () => void enviar();
    window.addEventListener("online", enLinea);
    const t = window.setInterval(() => void enviar(), 60_000);
    return () => {
      window.clearTimeout(inicial);
      quitar();
      window.removeEventListener("online", enLinea);
      window.clearInterval(t);
    };
  }, [enviar, refrescar]);

  const propios = pendientes.filter((p) => p.usuario === usuario);
  if (propios.length === 0) return null;
  const rechazados = propios.filter((p) => p.estado === "RECHAZADO").length;

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className={`chip ${rechazados ? "border-danger/40 text-danger" : "border-warn/30 text-warn"}`}
        title="Vales guardados en esta tablet que aún no llegan al servidor"
      >
        {rechazados ? <TriangleAlert size={13} /> : <CloudUpload size={13} />}
        {propios.length} {propios.length === 1 ? "vale" : "vales"} por enviar
      </button>

      {abierto && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-20" role="dialog" aria-modal="true" aria-label="Vales por enviar">
          <div className="panel w-full max-w-lg">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">Guardados sin conexión</h2>
                <p className="panel-subtitle">Se envían solos al volver la señal. No cierres sesión en esta tablet hasta que la lista quede vacía.</p>
              </div>
              <button type="button" onClick={() => setAbierto(false)} className="btn btn-ghost btn-sm" aria-label="Cerrar">
                <X size={16} />
              </button>
            </div>
            <ul className="divide-y divide-line">
              {propios.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 px-5 py-3 text-sm">
                  <div>
                    <div className="font-medium text-ink">{p.descripcion}</div>
                    <div className="text-xs text-muted">Capturado {new Date(p.capturado_en).toLocaleString("es-CL")}</div>
                    {p.estado === "RECHAZADO" && <div className="mt-1 text-xs text-danger">Rechazado: {p.error}. Corrígelo registrándolo de nuevo y descarta este.</div>}
                  </div>
                  {p.estado === "RECHAZADO" && (
                    <button type="button" onClick={() => descartarPendiente(p.id)} className="btn btn-ghost btn-sm" aria-label="Descartar">
                      <Trash2 size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex justify-end border-t border-line px-5 py-3">
              <button type="button" disabled={enviando || !navigator.onLine} onClick={() => void enviar()} className="btn btn-primary btn-sm">
                <CloudUpload size={14} />
                {enviando ? "Enviando…" : navigator.onLine ? "Enviar ahora" : "Sin señal"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
