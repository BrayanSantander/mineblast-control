/*
 * Limitador de solicitudes por ventana fija, en memoria del proceso.
 *
 * Protege el inicio de sesión contra fuerza bruta distribuida en muchas
 * cuentas y la API contra ráfagas abusivas. Es por instancia: con varias
 * tareas de ECS el límite efectivo se multiplica por su número,
 * lo que es aceptable porque el bloqueo por cuenta (5 intentos / 15 min)
 * se guarda en la base y sí es global. Para un límite global estricto se
 * puede agregar AWS WAF con una regla rate-based delante del balanceador (ALB).
 */

type Ventana = { inicio: number; cuenta: number };

const ventanas = new Map<string, Ventana>();
let ultimaLimpieza = Date.now();

export type Limite = { maximo: number; ventanaMs: number };

export const LIMITES = {
  login: { maximo: Number(process.env.MINEBLAST_LIMITE_LOGIN) || 10, ventanaMs: 60_000 },
  api: { maximo: Number(process.env.MINEBLAST_LIMITE_API) || 300, ventanaMs: 60_000 },
} satisfies Record<string, Limite>;

/* Devuelve los segundos de espera si se excede el límite, o 0 si puede pasar. */
export function consumir(clave: string, limite: Limite, ahora = Date.now()): number {
  if (ahora - ultimaLimpieza > 5 * 60_000) {
    for (const [k, v] of ventanas) if (ahora - v.inicio > 10 * 60_000) ventanas.delete(k);
    ultimaLimpieza = ahora;
  }
  const v = ventanas.get(clave);
  if (!v || ahora - v.inicio >= limite.ventanaMs) {
    ventanas.set(clave, { inicio: ahora, cuenta: 1 });
    return 0;
  }
  v.cuenta += 1;
  if (v.cuenta > limite.maximo) return Math.ceil((v.inicio + limite.ventanaMs - ahora) / 1000);
  return 0;
}

export function reiniciarLimites() {
  ventanas.clear();
}
