/*
 * Traducción del SQL de la aplicación (marcadores «?», estilo SQLite) al
 * dialecto de PostgreSQL. Módulo sin dependencias para poder probarlo solo.
 */

/* ------------------------------------------------------------------ */
/* Traducción de SQL para PostgreSQL                                    */
/* ------------------------------------------------------------------ */

const AHORA_PG = "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')";

export function traducirParaPostgres(sql: string): string {
  let salida = "";
  let n = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    // Literal de texto: se copia tal cual (incluye '' escapado).
    if (c === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
        else if (sql[j] === "'") break;
        else j++;
      }
      salida += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    // Identificador entre comillas dobles.
    if (c === '"') {
      const j = sql.indexOf('"', i + 1);
      salida += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    // Comentario de línea.
    if (c === "-" && sql[i + 1] === "-") {
      const j = sql.indexOf("\n", i);
      const fin = j === -1 ? sql.length : j;
      salida += sql.slice(i, fin);
      i = fin;
      continue;
    }
    if (c === "?") {
      n += 1;
      salida += "$" + n;
      i++;
      continue;
    }
    salida += c;
    i++;
  }
  return salida
    .replace(/\bCURRENT_TIMESTAMP\b/g, AHORA_PG)
    .replace(/\bAS\s+([a-z][a-z0-9_]*[A-Z][A-Za-z0-9_]*)\b/g, 'AS "$1"');
}

