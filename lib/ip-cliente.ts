/*
 * IP del cliente para el límite de solicitudes y el registro de sesiones (D19).
 *
 * X-Forwarded-For lo puede escribir cualquiera: el cliente envía
 * "X-Forwarded-For: 1.2.3.4" y, si se toma la primera entrada, cambia de
 * "IP" en cada intento y evade el límite de intentos de login. Cada proxy
 * confiable AGREGA al final la IP que vio, así que solo son fiables las
 * últimas N entradas, donde N es la cantidad de proxies propios delante de
 * la aplicación (en AWS: 1, el Application Load Balancer).
 *
 *   MINEBLAST_PROXIES_CONFIABLES = 1 (por omisión) → se usa la última entrada.
 *   MINEBLAST_PROXIES_CONFIABLES = 0 → se ignora la cabecera (sin proxy).
 */
type ConCabeceras = { headers: { get(nombre: string): string | null } };

export function proxiesConfiables(): number {
  const n = Number(process.env.MINEBLAST_PROXIES_CONFIABLES ?? 1);
  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : 1;
}

export function ipCliente(request: ConCabeceras, porDefecto = "local"): string {
  const n = proxiesConfiables();
  if (n === 0) return porDefecto;
  const entradas = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
  if (entradas.length === 0) return porDefecto;
  // La entrada que escribió el proxy confiable más externo (la de más a la derecha si N = 1).
  const ip = entradas[Math.max(0, entradas.length - n)];
  return /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : porDefecto;
}
