/*
 * Service worker de MineBlast Control.
 *
 * Permite abrir la aplicación en la tablet aunque no haya señal:
 *   - archivos de la aplicación (/_next/static, íconos y marca): caché primero, no cambian entre versiones;
 *   - pantallas: red primero; si no hay red, la última versión guardada o /offline;
 *   - API (/api/*): SIEMPRE red. Los datos de la operación no se guardan en
 *     caché; los vales capturados sin señal van a la cola de IndexedDB
 *     (lib/cola-offline.ts) y se reenvían al reconectar.
 */
const VERSION = "mineblast-v2"; // al cambiar la versión se borran las cachés anteriores
const ESTATICOS = `${VERSION}-estaticos`;
const PANTALLAS = `${VERSION}-pantallas`;
const PRECARGA = ["/offline", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (evento) => {
  evento.waitUntil(caches.open(PANTALLAS).then((c) => c.addAll(PRECARGA)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    caches
      .keys()
      .then((claves) => Promise.all(claves.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (evento) => {
  const { request } = evento;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // datos: solo red

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname.startsWith("/marca/")) {
    evento.respondWith(
      caches.open(ESTATICOS).then(async (cache) => {
        const guardada = await cache.match(request);
        if (guardada) return guardada;
        const respuesta = await fetch(request);
        if (respuesta.ok) cache.put(request, respuesta.clone());
        return respuesta;
      })
    );
    return;
  }

  if (request.mode === "navigate") {
    evento.respondWith(
      (async () => {
        const cache = await caches.open(PANTALLAS);
        try {
          const respuesta = await fetch(request);
          // Solo se guardan pantallas completas (no redirecciones a /login).
          if (respuesta.ok && !respuesta.redirected) cache.put(url.pathname, respuesta.clone());
          return respuesta;
        } catch {
          return (await cache.match(url.pathname)) || (await cache.match("/offline"));
        }
      })()
    );
  }
});
