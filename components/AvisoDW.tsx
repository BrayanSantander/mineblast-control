"use client";

import { RefreshCw, TriangleAlert } from "lucide-react";

export type EstadoDW = { disponible: boolean; mensaje?: string; ayuda?: string; motivo?: string };

/*
 * Aviso único cuando la base de análisis (Databricks) no responde. El
 * mensaje principal está en lenguaje del usuario; el detalle técnico queda
 * plegado para el encargado de informática.
 */
export function AvisoDW({ estado, onReintentar }: { estado: EstadoDW; onReintentar: () => void }) {
  return (
    <section className="panel border-warn/30 p-6">
      <div className="flex flex-col gap-5 md:flex-row md:items-start">
        <span className="kpi-icono h-12 w-12 bg-warn-soft text-warn">
          <TriangleAlert size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-white">Los indicadores no están disponibles en este momento</h2>
          <p className="mt-1.5 text-sm leading-6 text-ink-2">
            No fue posible conectarse con la información de análisis. Puedes seguir usando vales, inventario y conciliación con
            normalidad: lo que registres se guardará en este equipo y se enviará a la central cuando vuelva la conexión.
          </p>
          <p className="mt-3 text-sm leading-6 text-ink-2">
            Intenta de nuevo en unos minutos. Si el aviso continúa, informa al encargado de informática.
          </p>
          {(estado.mensaje || estado.ayuda) && (
            <details className="mt-4 rounded-lg border border-line bg-sunken px-4 py-3 text-[13px] text-muted">
              <summary className="cursor-pointer select-none font-medium text-ink-2">Información para el encargado de informática</summary>
              {estado.mensaje && <p className="mt-2">{estado.mensaje}</p>}
              {estado.ayuda && <p className="mt-2 font-mono text-[12px] text-brass-ink">{estado.ayuda}</p>}
            </details>
          )}
        </div>
        <button type="button" onClick={onReintentar} className="btn btn-secondary shrink-0">
          <RefreshCw size={15} /> Reintentar
        </button>
      </div>
    </section>
  );
}
