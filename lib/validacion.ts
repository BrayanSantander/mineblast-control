/*
 * Validación defensiva del cuerpo de las solicitudes (OWASP ASVS V5).
 * Antes de usar los datos, se rechaza lo que ninguna operación legítima
 * necesita: textos muy largos, listas enormes, anidación profunda o claves
 * que intentan contaminar prototipos de objetos (__proto__, constructor).
 */
export const LIMITES_ENTRADA = { texto: 500, lista: 100, profundidad: 5 };

const CLAVES_PROHIBIDAS = new Set(["__proto__", "constructor", "prototype"]);

export function problemaEnEntrada(valor: unknown, profundidad = 0): string | null {
  if (profundidad > LIMITES_ENTRADA.profundidad) return "La solicitud tiene demasiados niveles.";
  if (typeof valor === "string") {
    if (valor.length > LIMITES_ENTRADA.texto) return `Un campo supera los ${LIMITES_ENTRADA.texto} caracteres.`;
    // Caracteres de control (salvo salto de línea y tabulación) no tienen uso en un formulario.
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(valor)) return "Un campo contiene caracteres no permitidos.";
    return null;
  }
  if (typeof valor === "number") return Number.isFinite(valor) ? null : "Un número no es válido.";
  if (Array.isArray(valor)) {
    if (valor.length > LIMITES_ENTRADA.lista) return `Una lista supera los ${LIMITES_ENTRADA.lista} elementos.`;
    for (const v of valor) {
      const p = problemaEnEntrada(v, profundidad + 1);
      if (p) return p;
    }
    return null;
  }
  if (valor && typeof valor === "object") {
    for (const [k, v] of Object.entries(valor)) {
      if (CLAVES_PROHIBIDAS.has(k)) return "La solicitud contiene un campo no permitido.";
      const p = problemaEnEntrada(v, profundidad + 1);
      if (p) return p;
    }
  }
  return null;
}
