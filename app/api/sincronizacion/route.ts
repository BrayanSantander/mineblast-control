import { NextRequest, NextResponse } from "next/server";

import { requerirPermiso } from "@/lib/autorizacion";
import { registrarAuditoria } from "@/lib/cuentas";
import db from "@/lib/database";
import { DatabricksNoDisponible, queryDatabricks, type ParametrosDatabricks } from "@/lib/databricks";
import { detalleError } from "@/lib/errores";
import { SQL_CONCILIACIONES, SQL_LINEAS, SQL_MOVIMIENTOS, SQL_VALES } from "@/lib/operacion";
import { procesarDataWarehouse } from "@/lib/pipeline-dw";

/*
 * Envío de la cola local (cola_envio) a la capa operacional de Databricks.
 *
 * Cada registro se escribe con MERGE por registro_uuid (idempotente: un
 * reenvío no duplica) y con parámetros con nombre (D18): ningún valor se
 * concatena al texto SQL. La capa operacional es un espejo desnormalizado
 * (nombres de explosivo, lote, labor…), con las columnas nuevas del modelo
 * v2: nro_linea, cantidades despachada/devuelta y los UUID de origen.
 * WITH SCHEMA EVOLUTION agrega esas columnas a una tabla espejo de la v11.
 */

type Columna = { nombre: string; tipo: "STRING" | "DATE" | "TIMESTAMP" | "DOUBLE" | "INT" };

const C = (nombre: string, tipo: Columna["tipo"] = "STRING"): Columna => ({ nombre, tipo });

const ESPEJO: Record<string, { tabla: string; columnas: Columna[] }> = {
  vales: {
    tabla: "mineblast.operacional.vales",
    columnas: [
      C("registro_uuid"), C("numero_vale"), C("fecha_vale", "DATE"), C("fecha_disparo", "DATE"), C("turno"), C("sector"),
      C("labor"), C("nivel"), C("tipo"), C("tipo_diagrama"), C("supervisor"), C("estado"), C("fuente_origen"),
      C("creado_en", "TIMESTAMP"), C("actualizado_en", "TIMESTAMP"),
    ],
  },
  vale_detalle: {
    tabla: "mineblast.operacional.vale_detalle",
    columnas: [
      C("registro_uuid"), C("vale_uuid"), C("nro_linea", "INT"), C("explosivo"), C("cantidad", "DOUBLE"),
      C("cantidad_despachada", "DOUBLE"), C("cantidad_devuelta", "DOUBLE"), C("unidad"), C("lote"), C("creado_en", "TIMESTAMP"),
    ],
  },
  movimientos: {
    tabla: "mineblast.operacional.movimientos_inventario",
    columnas: [
      C("registro_uuid"), C("fecha", "DATE"), C("tipo_movimiento"), C("explosivo"), C("cantidad", "DOUBLE"), C("unidad"), C("lote"),
      C("vale_id", "INT"), C("vale_uuid"), C("nro_linea", "INT"), C("conciliacion_uuid"), C("observacion"), C("proveedor"),
      C("documento_referencia"), C("responsable"), C("fuente_origen"), C("creado_en", "TIMESTAMP"),
    ],
  },
  conciliaciones: {
    tabla: "mineblast.operacional.conciliaciones",
    columnas: [
      C("registro_uuid"), C("fecha", "DATE"), C("explosivo"), C("lote"), C("unidad"), C("stock_sistema", "DOUBLE"),
      C("stock_fisico", "DOUBLE"), C("diferencia", "DOUBLE"), C("responsable"), C("observacion"), C("estado"),
      C("ajuste_generado", "INT"), C("fuente_origen"), C("creado_en", "TIMESTAMP"),
    ],
  },
};

/* Sentencia MERGE parametrizada para una tabla espejo. */
function sentenciaMerge(clave: keyof typeof ESPEJO): string {
  const { tabla, columnas } = ESPEJO[clave];
  const seleccion = columnas
    .map((c) => (c.tipo === "STRING" ? `NULLIF(:${c.nombre}, '') AS ${c.nombre}` : `CAST(NULLIF(:${c.nombre}, '') AS ${c.tipo}) AS ${c.nombre}`))
    .join(",\n        ");
  // MINEBLAST_DATABRICKS_SCHEMA_EVOLUTION=0 si el warehouse no la admite (ver databricks/03_operacional_v2.sql).
  const evolucion = process.env.MINEBLAST_DATABRICKS_SCHEMA_EVOLUTION === "0" ? "" : " WITH SCHEMA EVOLUTION";
  return `MERGE${evolucion} INTO ${tabla} AS destino
    USING (
      SELECT
        ${seleccion},
        CURRENT_TIMESTAMP() AS fecha_ingesta
    ) AS origen
    ON destino.registro_uuid = origen.registro_uuid
    WHEN MATCHED THEN UPDATE SET *
    WHEN NOT MATCHED THEN INSERT *`;
}

function parametros(clave: keyof typeof ESPEJO, fila: Record<string, unknown>): ParametrosDatabricks {
  const p: ParametrosDatabricks = {};
  for (const c of ESPEJO[clave].columnas) {
    const v = fila[c.nombre];
    p[c.nombre] = v === null || v === undefined ? null : typeof v === "number" ? v : String(v);
  }
  return p;
}

async function enviar(clave: keyof typeof ESPEJO, fila: Record<string, unknown>) {
  await queryDatabricks(sentenciaMerge(clave), parametros(clave, fila));
  const confirmacion = await queryDatabricks(
    `SELECT registro_uuid FROM ${ESPEJO[clave].tabla} WHERE registro_uuid = :registro_uuid LIMIT 1`,
    { registro_uuid: String(fila.registro_uuid) }
  );
  if (!Array.isArray(confirmacion) || confirmacion.length === 0) {
    throw new Error(`Databricks no confirmó el registro ${String(fila.registro_uuid)} en ${ESPEJO[clave].tabla}.`);
  }
}

type Pendiente = { id: number; entidad: string; registro_id: number; registro_uuid: string };

async function marcarEnviado(p: Pendiente) {
  await db.ejecutar(
    `UPDATE cola_envio SET estado = 'SINCRONIZADO', sincronizado_en = CURRENT_TIMESTAMP, ultimo_error = NULL WHERE id = ?`,
    p.id
  );
}

async function marcarError(p: Pendiente, error: unknown) {
  await db.ejecutar(
    `UPDATE cola_envio SET estado = 'ERROR', intentos = intentos + 1, ultimo_error = ? WHERE id = ?`,
    String((error as Error)?.message ?? error ?? "Error desconocido").slice(0, 1000),
    p.id
  );
}

async function enviarVale(p: Pendiente) {
  const vale = await db.uno(`${SQL_VALES} WHERE v.id = ?`, p.registro_id);
  if (!vale) throw new Error(`El vale ${p.registro_id} ya no existe en la base local.`);
  await enviar("vales", vale);
  const lineas = await db.todos(`${SQL_LINEAS} WHERE d.vale_id = ? ORDER BY d.nro_linea`, p.registro_id);
  for (const l of lineas) await enviar("vale_detalle", l);
  await db.ejecutar(`UPDATE vale_detalle SET sincronizado = 1, fecha_sincronizacion = CURRENT_TIMESTAMP WHERE vale_id = ?`, p.registro_id);
  await db.ejecutar(`UPDATE vale SET sincronizado = 1, fecha_sincronizacion = CURRENT_TIMESTAMP WHERE id = ?`, p.registro_id);
}

async function enviarMovimiento(p: Pendiente) {
  const m = await db.uno(`${SQL_MOVIMIENTOS} WHERE m.id = ?`, p.registro_id);
  if (!m) throw new Error(`El movimiento ${p.registro_id} ya no existe en la base local.`);
  await enviar("movimientos", m);
  await db.ejecutar(`UPDATE movimiento_inventario SET sincronizado = 1, fecha_sincronizacion = CURRENT_TIMESTAMP WHERE id = ?`, p.registro_id);
}

async function enviarConciliacion(p: Pendiente) {
  const c = await db.uno(`${SQL_CONCILIACIONES} WHERE c.id = ?`, p.registro_id);
  if (!c) throw new Error(`La conciliación ${p.registro_id} ya no existe en la base local.`);
  await enviar("conciliaciones", c);
  await db.ejecutar(`UPDATE conciliacion SET sincronizado = 1, fecha_sincronizacion = CURRENT_TIMESTAMP WHERE id = ?`, p.registro_id);
}

/*
 * Catálogo de explosivos (nombre, familia, unidad) para las dimensiones del
 * DW. Es una sola sentencia con parámetros; si la tabla aún no existe en
 * Databricks (databricks/03_operacional_v2.sql) no bloquea el envío.
 */
async function enviarCatalogo(): Promise<string> {
  const filas = await db.todos<{ nombre: string; familia: string; unidad: string }>(
    `SELECT e.nombre, f.nombre AS familia, u.codigo AS unidad
       FROM explosivo e JOIN familia_explosivo f ON f.id = e.familia_id JOIN unidad_medida u ON u.id = e.unidad_id
      ORDER BY e.id`
  );
  if (filas.length === 0) return "SIN_CAMBIOS";
  const p: ParametrosDatabricks = {};
  const seleccion = filas
    .map((f, i) => {
      p[`n${i}`] = f.nombre;
      p[`f${i}`] = f.familia;
      p[`u${i}`] = f.unidad;
      return `SELECT :n${i} AS nombre, :f${i} AS familia, :u${i} AS unidad`;
    })
    .join(" UNION ALL ");
  try {
    await queryDatabricks(
      `MERGE INTO mineblast.operacional.explosivos AS destino
       USING (SELECT nombre, familia, unidad, CURRENT_TIMESTAMP() AS fecha_ingesta FROM (${seleccion}) c) AS origen
       ON destino.nombre = origen.nombre
       WHEN MATCHED THEN UPDATE SET familia = origen.familia, unidad = origen.unidad, fecha_ingesta = origen.fecha_ingesta
       WHEN NOT MATCHED THEN INSERT (nombre, familia, unidad, fecha_ingesta)
         VALUES (origen.nombre, origen.familia, origen.unidad, origen.fecha_ingesta)`,
      p
    );
    return "OK";
  } catch (error) {
    console.warn("No se pudo actualizar el catálogo de explosivos en Databricks:", (error as Error)?.message ?? error);
    return "ERROR";
  }
}

const ENVIO: Record<string, (p: Pendiente) => Promise<void>> = {
  VALE: enviarVale,
  MOVIMIENTO_INVENTARIO: enviarMovimiento,
  CONCILIACION: enviarConciliacion,
};

async function conteo(entidad: string) {
  const f = await db.uno<{ pendientes: number; sincronizados: number }>(
    `SELECT COALESCE(SUM(CASE WHEN estado <> 'SINCRONIZADO' THEN 1 ELSE 0 END), 0) AS pendientes,
            COALESCE(SUM(CASE WHEN estado = 'SINCRONIZADO' THEN 1 ELSE 0 END), 0) AS sincronizados
       FROM cola_envio WHERE entidad = ?`,
    entidad
  );
  return { pendientes: Number(f?.pendientes ?? 0), sincronizados: Number(f?.sincronizados ?? 0) };
}

export async function GET(request: NextRequest) {
  const { respuesta: denegado } = await requerirPermiso(request, "SINCRONIZAR");
  if (denegado) return denegado;

  try {
    return NextResponse.json({
      vales: await conteo("VALE"),
      movimientos: await conteo("MOVIMIENTO_INVENTARIO"),
      conciliaciones: await conteo("CONCILIACION"),
    });
  } catch (error) {
    console.error("Error GET /api/sincronizacion:", error);
    return NextResponse.json({ error: "No fue posible consultar el estado de sincronización." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { usuario: sesion, respuesta: denegado } = await requerirPermiso(request, "SINCRONIZAR");
  if (denegado) return denegado;

  const procesados = { VALE: 0, MOVIMIENTO_INVENTARIO: 0, CONCILIACION: 0 } as Record<string, number>;
  let registrosConError = 0;
  let ultimoError = "";
  // Distingue «no hay conexión» de «Databricks respondió, pero rechazó la sentencia».
  let sinConexion = false;

  try {
    // Orden: vales (y sus líneas), movimientos y conciliaciones, cada grupo por id.
    const pendientes = await db.todos<Pendiente>(
      `SELECT id, entidad, registro_id, registro_uuid FROM cola_envio
        WHERE estado <> 'SINCRONIZADO'
        ORDER BY CASE entidad WHEN 'VALE' THEN 1 WHEN 'MOVIMIENTO_INVENTARIO' THEN 2 ELSE 3 END, registro_id`
    );

    for (const p of pendientes) {
      const fn = ENVIO[p.entidad];
      if (!fn) continue;
      try {
        await fn(p);
        await marcarEnviado(p);
        procesados[p.entidad] += 1;
      } catch (error) {
        registrosConError += 1;
        ultimoError = String((error as Error)?.message ?? error);
        console.error(`Error sincronizando ${p.entidad} ${p.registro_uuid}:`, error);
        await marcarError(p, error);
        // Sin conexión o sin credencial: no tiene sentido intentar el resto ahora.
        if (error instanceof DatabricksNoDisponible && error.motivo !== "CONSULTA") {
          sinConexion = true;
          registrosConError += pendientes.length - pendientes.indexOf(p) - 1;
          break;
        }
      }
    }

    const total0 = procesados.VALE + procesados.MOVIMIENTO_INVENTARIO + procesados.CONCILIACION;
    const catalogo = total0 > 0 ? await enviarCatalogo() : "SIN_CAMBIOS";

    /*
     * El pipeline se ejecuta siempre: recupera registros que ya llegaron a
     * la capa operacional pero aún no se procesaron hacia el DW.
     */
    let pipeline: unknown;
    try {
      pipeline = await procesarDataWarehouse();
    } catch (error) {
      pipeline = { estado: "ERROR", mensaje: (error as Error)?.message ?? "Error procesando el Data Warehouse." };
      console.error("Error ejecutando pipeline DW:", error);
    }

    const total = procesados.VALE + procesados.MOVIMIENTO_INVENTARIO + procesados.CONCILIACION;
    const estadoGlobal =
      registrosConError === 0 ? "OK" : total > 0 ? "PARCIAL" : sinConexion ? "SIN_CONEXION" : "RECHAZADO";

    await registrarAuditoria(
      sesion.usuario,
      "SINCRONIZACION",
      "SINCRONIZACION",
      null,
      `Estado ${estadoGlobal}: ${total} enviado(s), ${registrosConError} con error.`
    );

    return NextResponse.json({
      mensaje:
        estadoGlobal === "OK"
          ? "Envío a la central completado."
          : estadoGlobal === "PARCIAL"
            ? "Envío parcial: algunos registros siguen pendientes."
            : estadoGlobal === "RECHAZADO"
              ? "La central respondió, pero rechazó los registros. Siguen guardados en este equipo y pendientes; el detalle técnico está en el registro del servidor."
              : "Sin conexión con la central. Los registros siguen guardados en este equipo y quedan pendientes.",
      vales_procesados: procesados.VALE,
      movimientos_procesados: procesados.MOVIMIENTO_INVENTARIO,
      conciliaciones_procesadas: procesados.CONCILIACION,
      registros_con_error: registrosConError,
      estado: estadoGlobal,
      detalle_error: registrosConError > 0 ? (process.env.NODE_ENV === "production" ? "Ver registro del servidor." : ultimoError) : null,
      catalogo,
      pipeline,
    });
  } catch (error) {
    console.error("Error general de sincronización:", error);
    return NextResponse.json({ error: "No fue posible completar la sincronización.", detalle: detalleError(error) }, { status: 500 });
  }
}
