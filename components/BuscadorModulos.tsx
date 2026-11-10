"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardList, CornerDownLeft, Search } from "lucide-react";

type Item = { href: string; etiqueta: string; icono: typeof Search };
type Grupo = { titulo: string; items: Item[] };

const normalizar = (t: string) =>
  t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/*
 * Buscador de la barra superior: encuentra módulos permitidos para el
 * perfil y busca vales por número. Atajo: Ctrl + K.
 */
export default function BuscadorModulos({ grupos }: { grupos: Grupo[] }) {
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [indice, setIndice] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const puedeVerVales = grupos.some((g) => g.items.some((i) => i.href === "/vales/lista"));

  const resultados = useMemo(() => {
    const q = normalizar(texto.trim());
    const modulos = grupos.flatMap((g) =>
      g.items
        .filter((i) => !q || normalizar(`${i.etiqueta} ${g.titulo}`).includes(q))
        .map((i) => ({ ...i, grupo: g.titulo }))
    );
    const lista: { href: string; etiqueta: string; grupo: string; icono: typeof Search }[] = [...modulos];
    if (q && puedeVerVales) {
      lista.push({
        href: `/vales/lista?buscar=${encodeURIComponent(texto.trim())}`,
        etiqueta: `Buscar vale «${texto.trim()}»`,
        grupo: "Vales",
        icono: ClipboardList,
      });
    }
    return lista;
  }, [texto, grupos, puedeVerVales]);

  useEffect(() => {
    function atajo(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        setAbierto(true);
      }
    }
    window.addEventListener("keydown", atajo);
    return () => window.removeEventListener("keydown", atajo);
  }, []);

  function ir(href: string) {
    setAbierto(false);
    setTexto("");
    input.current?.blur();
    router.push(href);
  }

  return (
    <div className="relative w-full max-w-md">
      <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
      <input
        ref={input}
        value={texto}
        onChange={(e) => {
          setTexto(e.target.value);
          setIndice(0);
          setAbierto(true);
        }}
        onFocus={() => setAbierto(true)}
        onBlur={() => window.setTimeout(() => setAbierto(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setIndice((i) => Math.min(i + 1, resultados.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setIndice((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter" && resultados[indice]) {
            ir(resultados[indice].href);
          } else if (e.key === "Escape") {
            setAbierto(false);
            input.current?.blur();
          }
        }}
        placeholder="Buscar sección o número de vale…"
        aria-label="Buscar"
        className="h-10 w-full rounded-lg border border-line bg-sunken pl-10 pr-16 text-sm text-ink outline-none transition-colors placeholder:text-faint hover:border-line-strong focus:border-brass"
      />
      <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-line px-1.5 py-0.5 font-sans text-[10px] text-faint">
        Ctrl K
      </kbd>

      {abierto && resultados.length > 0 && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 top-12 z-50 overflow-hidden rounded-xl border border-line-strong bg-raised py-1.5 shadow-2xl"
        >
          {resultados.slice(0, 8).map((r, i) => {
            const Icono = r.icono;
            return (
              <li key={r.href} role="option" aria-selected={i === indice}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => ir(r.href)}
                  onMouseEnter={() => setIndice(i)}
                  className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-sm ${
                    i === indice ? "bg-brand-soft text-white" : "text-ink-2"
                  }`}
                >
                  <Icono size={16} className={i === indice ? "text-brass" : "text-faint"} />
                  <span className="flex-1">{r.etiqueta}</span>
                  <span className="text-xs text-faint">{r.grupo}</span>
                  {i === indice && <CornerDownLeft size={13} className="text-faint" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
