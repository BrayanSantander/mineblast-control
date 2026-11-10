/*
 * Verificación de la cadena de sellos de la auditoría.
 *
 * Cada evento guarda hash = SHA-256(hash_anterior ␟ campos del evento),
 * calculado por un disparador de la base (lib/esquema.ts). Esta función
 * recalcula todos los sellos y recorre la cadena desde su cabeza:
 *   - un evento modificado no coincide con su sello;
 *   - un evento borrado rompe el enlace del siguiente;
 *   - un evento insertado a mano sin pasar por el disparador queda fuera.
 * Los eventos anteriores a la incorporación del sellado se informan aparte.
 */
import { createHash } from "node:crypto";

import db from "@/lib/database";

type Evento = {
  id: number;
  registro_uuid: string;
  usuario: string | null;
  accion: string;
  entidad: string;
  registro_id: number | null;
  detalle: string | null;
  fecha: string;
  hash_anterior: string | null;
  hash: string | null;
};

const SEP = String.fromCharCode(31);

export function selloDe(e: Evento, anterior: string): string {
  const texto = [anterior, e.registro_uuid, e.usuario ?? "", e.accion, e.entidad, e.registro_id ?? "", e.detalle ?? "", e.fecha].join(SEP);
  return createHash("sha256").update(texto, "utf8").digest("hex");
}

export type ResultadoVerificacion = {
  integra: boolean;
  eventos: number;
  sellados: number;
  sin_sello: number;
  alterados: number[];
  fuera_de_cadena: number[];
  enlaces_rotos: number;
  cabeza: string;
};

export async function verificarCadena(): Promise<ResultadoVerificacion> {
  const filas = await db.todos<Evento>(
    `SELECT id, registro_uuid, usuario, accion, entidad, registro_id, detalle, fecha, hash_anterior, hash FROM auditoria ORDER BY id`
  );
  const cadena = (await db.uno<{ ultimo_hash: string; eventos: number }>(`SELECT ultimo_hash, eventos FROM auditoria_cadena WHERE id = 1`)) ?? {
    ultimo_hash: "",
    eventos: 0,
  };

  const sellados = filas.filter((f) => f.hash);
  const alterados = sellados.filter((f) => selloDe(f, f.hash_anterior ?? "") !== f.hash).map((f) => f.id);

  // Recorre la cadena hacia atrás desde la cabeza.
  const porHash = new Map(sellados.map((f) => [f.hash as string, f]));
  const visitados = new Set<number>();
  let actual = cadena.ultimo_hash;
  let enlacesRotos = 0;
  while (actual) {
    const f = porHash.get(actual);
    if (!f || visitados.has(f.id)) {
      enlacesRotos += 1;
      break;
    }
    visitados.add(f.id);
    actual = f.hash_anterior ?? "";
  }
  const fuera = sellados.filter((f) => !visitados.has(f.id)).map((f) => f.id);
  if (Number(cadena.eventos) !== sellados.length) enlacesRotos += 1;

  return {
    integra: alterados.length === 0 && fuera.length === 0 && enlacesRotos === 0,
    eventos: filas.length,
    sellados: sellados.length,
    sin_sello: filas.length - sellados.length,
    alterados,
    fuera_de_cadena: fuera,
    enlaces_rotos: enlacesRotos,
    cabeza: cadena.ultimo_hash,
  };
}
