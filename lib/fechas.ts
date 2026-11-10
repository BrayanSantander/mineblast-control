/*
 * Fechas en la zona horaria del usuario.
 *
 * toISOString() entrega la fecha en UTC: en Chile, después de las 21:00
 * (o 20:00 en horario de verano) ya marca el día siguiente. Por eso los
 * formularios usan la fecha local, y las marcas de tiempo de SQLite
 * (CURRENT_TIMESTAMP, en UTC) se convierten antes de mostrarse.
 */

export function fechaLocalISO(d: Date = new Date()): string {
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-${dia}`;
}

/* «2026-10-27 01:20:03» (UTC de SQLite) → «26-10-2026 22:20» en hora local. */
export function marcaLocal(valor: string | null | undefined): string {
  if (!valor) return "—";
  const iso = valor.includes("T") ? valor : valor.replace(" ", "T") + "Z";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return valor;
  return new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short" }).format(d);
}
