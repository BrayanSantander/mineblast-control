/*
 * Cola de registros capturados sin conexión (solo navegador).
 *
 * En la mina la señal se corta en interior. Cuando el Jefe de Turno guarda
 * un vale y no hay red, el vale queda en la base local del navegador
 * (IndexedDB) de la tablet, con su registro_uuid ya asignado. Al volver la
 * conexión se reenvía a /api/vales; el servidor reconoce el UUID y nunca
 * crea duplicados, aunque el envío se repita.
 *
 * Reglas:
 *   - cada registro guarda qué usuario lo capturó y solo se envía con la
 *     sesión de esa misma persona (la auditoría queda a su nombre);
 *   - 2xx, o «ya estaba registrado»: se borra de la cola;
 *   - 401/403: se detiene y se espera a que la persona ingrese de nuevo;
 *   - 400/409 (datos inválidos o número de vale repetido): queda marcado
 *     con el error para corregirlo; no se reintenta solo;
 *   - error de red o 5xx: se reintenta en el siguiente ciclo.
 */

export type RegistroPendiente = {
  id: string; // = registro_uuid
  url: string;
  cuerpo: Record<string, unknown>;
  usuario: string;
  descripcion: string;
  capturado_en: string;
  intentos: number;
  error?: string;
  estado: "PENDIENTE" | "RECHAZADO";
};

const BASE = "mineblast-offline";
const ALMACEN = "pendientes";
const EVENTO = "mineblast:cola";

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(BASE, 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(ALMACEN)) r.result.createObjectStore(ALMACEN, { keyPath: "id" });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}

async function operar<T>(modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrir();
  try {
    return await new Promise<T>((ok, mal) => {
      const tx = db.transaction(ALMACEN, modo);
      const req = fn(tx.objectStore(ALMACEN));
      tx.oncomplete = () => ok(req.result);
      tx.onerror = () => mal(tx.error);
      tx.onabort = () => mal(tx.error);
    });
  } finally {
    db.close();
  }
}

function avisar() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENTO));
}

export function alCambiarCola(fn: () => void) {
  window.addEventListener(EVENTO, fn);
  return () => window.removeEventListener(EVENTO, fn);
}

export async function listarPendientes(): Promise<RegistroPendiente[]> {
  if (typeof indexedDB === "undefined") return [];
  const todos = await operar<RegistroPendiente[]>("readonly", (s) => s.getAll() as IDBRequest<RegistroPendiente[]>);
  return todos.sort((a, b) => a.capturado_en.localeCompare(b.capturado_en));
}

export async function guardarPendiente(r: Omit<RegistroPendiente, "intentos" | "estado">) {
  await operar("readwrite", (s) => s.put({ ...r, intentos: 0, estado: "PENDIENTE" }));
  avisar();
}

export async function descartarPendiente(id: string) {
  await operar("readwrite", (s) => s.delete(id));
  avisar();
}

/* Un error de red (no una respuesta del servidor) significa «sin conexión». */
export function esErrorDeRed(e: unknown) {
  return e instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false);
}

let enviando: Promise<{ enviados: number; pendientes: number }> | null = null;

/*
 * Reenvía la cola. Solo envía los registros del usuario de la sesión
 * actual. Devuelve cuántos se enviaron y cuántos quedan.
 */
export function enviarPendientes(usuarioActual: string) {
  if (!enviando) {
    enviando = (async () => {
      let enviados = 0;
      for (const r of await listarPendientes()) {
        if (r.estado !== "PENDIENTE" || r.usuario !== usuarioActual) continue;
        let respuesta: Response;
        try {
          respuesta = await fetch(r.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...r.cuerpo, registro_uuid: r.id, capturado_en: r.capturado_en }),
          });
        } catch {
          break; // sigue sin conexión
        }
        if (respuesta.ok) {
          await operar("readwrite", (s) => s.delete(r.id));
          enviados += 1;
          continue;
        }
        if (respuesta.status === 401 || respuesta.status === 403) break;
        if (respuesta.status === 400 || respuesta.status === 409) {
          const j = await respuesta.json().catch(() => ({}));
          await operar("readwrite", (s) =>
            s.put({ ...r, intentos: r.intentos + 1, estado: "RECHAZADO", error: j.error ?? `HTTP ${respuesta.status}` })
          );
          continue;
        }
        await operar("readwrite", (s) => s.put({ ...r, intentos: r.intentos + 1, error: `HTTP ${respuesta.status}` }));
        break; // 5xx o 429: se reintenta después
      }
      avisar();
      const pendientes = (await listarPendientes()).length;
      return { enviados, pendientes };
    })().finally(() => {
      enviando = null;
    });
  }
  return enviando;
}

/*
 * Mensaje para una operación que necesita al servidor (despacho, ajuste,
 * conciliación, ingreso) cuando falla por falta de red: en vez del error
 * técnico del navegador, explica que no se registró y qué hacer.
 */
export function mensajeDeError(e: unknown, operacion: string, porDefecto: string) {
  if (esErrorDeRed(e)) {
    return `Sin conexión: ${operacion} necesita confirmar el saldo con el servidor y no se registró. Inténtalo cuando vuelva la señal.`;
  }
  return e instanceof Error ? e.message : porDefecto;
}
