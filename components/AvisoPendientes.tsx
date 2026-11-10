"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Bell } from "lucide-react";

/*
 * Campana de la barra superior: muestra cuántos registros locales
 * esperan sincronización con el servicio central.
 */
export default function AvisoPendientes() {
  const [pendientes, setPendientes] = useState<number | null>(null);

  useEffect(() => {
    let activo = true;

    async function consultar() {
      try {
        const r = await fetch("/api/sincronizacion", { cache: "no-store" });
        if (!r.ok) return;
        const j = await r.json();
        const total = ["vales", "movimientos", "conciliaciones"].reduce(
          (s, k) => s + Number(j?.[k]?.pendientes ?? 0),
          0
        );
        if (activo) setPendientes(total);
      } catch {
        /* sin conexión: se mantiene el último valor */
      }
    }

    consultar();
    const t = window.setInterval(consultar, 60_000);
    return () => {
      activo = false;
      window.clearInterval(t);
    };
  }, []);

  const hay = (pendientes ?? 0) > 0;

  return (
    <Link
      href="/vales/lista"
      title={hay ? `${pendientes} registro(s) por enviar a la central` : "Todo enviado a la central"}
      aria-label={hay ? `${pendientes} registros por enviar a la central` : "Sin pendientes"}
      className="relative ml-1 flex h-10 w-10 items-center justify-center rounded-lg border border-line text-ink-2 transition-colors hover:border-line-strong hover:text-white"
    >
      <Bell size={17} strokeWidth={1.8} />
      {hay && (
        <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold text-white ring-2 ring-canvas">
          {pendientes! > 99 ? "99+" : pendientes}
        </span>
      )}
    </Link>
  );
}
