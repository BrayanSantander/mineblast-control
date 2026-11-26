import { NextRequest, NextResponse } from "next/server";
import { requerirPermiso } from "@/lib/autorizacion";
import { queryDatabricks } from "@/lib/databricks";
import { resumirOrigen } from "@/lib/origen-datos";
import { detalleError } from "@/lib/errores";

/** Fila devuelta por Databricks: columnas con nombre y valor sin tipo fijo. */
type FilaDW = Record<string, unknown>;

function numeroSeguro(valor: unknown) {
  const numero = Number(valor);

  return Number.isFinite(numero)
    ? numero
    : 0;
}

function textoSeguro(valor: unknown) {
  if (
    valor === null ||
    valor === undefined
  ) {
    return "";
  }

  return String(valor);
}

export async function GET(request: NextRequest) {
  const { respuesta: denegado } = await requerirPermiso(request, "VER_REPORTES");
  if (denegado) return denegado;

  try {
    const { searchParams } =
      new URL(request.url);

    const anioParametro =
      searchParams.get("anio");

    const mesParametro =
      searchParams.get("mes");

    // Año y mes se insertan en el SQL: solo se aceptan enteros en rango.
    const anio =
      anioParametro && Number.isInteger(Number(anioParametro)) && Number(anioParametro) >= 2022 && Number(anioParametro) <= 2100
        ? Number(anioParametro)
        : 2026;

    const mes =
      mesParametro && Number.isInteger(Number(mesParametro)) && Number(mesParametro) >= 1 && Number(mesParametro) <= 12
        ? Number(mesParametro)
        : null;

    const filtroMesDashboard =
      mes !== null
        ? `AND numero_mes = ${mes}`
        : "";

    const filtroMesConciliacion =
      mes !== null
        ? `AND numero_mes = ${mes}`
        : "";

    const [
      resumenResultado,
      equivalenteResultado,
      consumoResultado,
      conciliacionResultado,
      detalleConciliacionResultado,
      origenResultado,
    ] = await Promise.all([
      /*
       * =====================================================
       * 1. KPI OPERACIONALES
       * =====================================================
       */

      queryDatabricks(`
        SELECT
          COALESCE(
            SUM(avance_metros),
            0
          ) AS metros_avance,

          COALESCE(
            SUM(toneladas),
            0
          ) AS toneladas,

          COALESCE(
            SUM(disparos),
            0
          ) AS disparos,

          COALESCE(
            SUM(consumo_total),
            0
          ) AS consumo_total,

          COALESCE(
            SUM(costo_total_explosivos),
            0
          ) AS costo_total_explosivos,

          CASE
            WHEN COALESCE(
              SUM(avance_metros),
              0
            ) > 0
            THEN
              COALESCE(
                SUM(costo_total_explosivos),
                0
              )
              /
              SUM(avance_metros)
            ELSE 0
          END AS costo_por_metro,

          CASE
            WHEN COALESCE(
              SUM(toneladas),
              0
            ) > 0
            THEN
              COALESCE(
                SUM(costo_total_explosivos),
                0
              )
              /
              SUM(toneladas)
            ELSE 0
          END AS costo_por_tonelada

        FROM mineblast.analytics.vw_dashboard_kpi_mensual

        WHERE anio = ${anio}

        ${filtroMesDashboard}
      `),

      /*
       * =====================================================
       * 2. CONSUMO EQUIVALENTE
       * =====================================================
       */

      queryDatabricks(`
        SELECT
          COALESCE(
            SUM(consumo_equivalente),
            0
          ) AS consumo_equivalente_total

        FROM mineblast.analytics.vw_consumo_equivalente

        WHERE anio = ${anio}

        ${
          mes !== null
            ? `AND numero_mes = ${mes}`
            : ""
        }
      `),

      /*
       * =====================================================
       * 3. CONSUMO POR EXPLOSIVO
       * =====================================================
       */

      queryDatabricks(`
        SELECT
          explosivo,

          COALESCE(
            SUM(cantidad_total),
            0
          ) AS cantidad_total

        FROM mineblast.analytics.vw_consumo_explosivo_mensual

        WHERE anio = ${anio}

        ${filtroMesDashboard}

        GROUP BY explosivo

        ORDER BY cantidad_total DESC
      `),

      /*
       * =====================================================
       * 4. KPI DE CONCILIACION
       * =====================================================
       */

      queryDatabricks(`
        SELECT
          COUNT(*) AS conciliaciones_realizadas,

          SUM(
            CASE
              WHEN diferencia = 0
                THEN 1
              ELSE 0
            END
          ) AS conciliaciones_correctas,

          SUM(
            CASE
              WHEN diferencia <> 0
                THEN 1
              ELSE 0
            END
          ) AS conciliaciones_con_diferencia,

          SUM(
            CASE
              WHEN diferencia < 0
                THEN 1
              ELSE 0
            END
          ) AS faltantes,

          SUM(
            CASE
              WHEN diferencia > 0
                THEN 1
              ELSE 0
            END
          ) AS sobrantes,

          COALESCE(
            SUM(
              ABS(diferencia)
            ),
            0
          ) AS diferencia_absoluta_total,

          CASE
            WHEN COUNT(*) > 0
            THEN ROUND(
              100.0
              *
              SUM(
                CASE
                  WHEN diferencia = 0
                    THEN 1
                  ELSE 0
                END
              )
              /
              COUNT(*),
              2
            )
            ELSE 0
          END AS porcentaje_conciliacion_correcta

        FROM mineblast.analytics.vw_conciliacion_inventario

        WHERE anio = ${anio}

        ${filtroMesConciliacion}
      `),

      /*
       * =====================================================
       * 5. DETALLE DE CONCILIACIONES
       * =====================================================
       */

      queryDatabricks(`
        SELECT
          fecha,
          explosivo,
          lote,
          unidad,
          stock_sistema,
          stock_fisico,
          diferencia,
          tipo_diferencia,
          estado,
          responsable

        FROM mineblast.analytics.vw_conciliacion_inventario

        WHERE anio = ${anio}

        ${filtroMesConciliacion}

        ORDER BY fecha DESC
      `),

      /* 6. Origen del dato del período (sintético u operacional), ver lib/origen-datos.ts */
      queryDatabricks(`
        SELECT COALESCE(fc.tipo_dato, 'SIN_CLASIFICAR') AS tipo_dato, COUNT(*) AS lineas, ROUND(SUM(fc.cantidad), 2) AS cantidad
        FROM mineblast.dw.fact_consumo_explosivos fc
        JOIN mineblast.dw.dim_fecha df ON fc.fecha_key = df.fecha_key
        WHERE df.anio = ${anio}
        ${mes !== null ? `AND df.numero_mes = ${mes}` : ""}
        GROUP BY COALESCE(fc.tipo_dato, 'SIN_CLASIFICAR')
      `),
    ]);

    const origen = resumirOrigen(origenResultado);

    const resumenFila: FilaDW =
      Array.isArray(
        resumenResultado
      ) &&
      resumenResultado.length > 0
        ? resumenResultado[0]
        : {};

    const equivalenteFila: FilaDW =
      Array.isArray(
        equivalenteResultado
      ) &&
      equivalenteResultado.length > 0
        ? equivalenteResultado[0]
        : {};

    const conciliacionFila: FilaDW =
      Array.isArray(
        conciliacionResultado
      ) &&
      conciliacionResultado.length > 0
        ? conciliacionResultado[0]
        : {};

    const metrosAvance =
      numeroSeguro(
        resumenFila
          ?.metros_avance
      );

    const toneladas =
      numeroSeguro(
        resumenFila
          ?.toneladas
      );

    const consumoEquivalenteTotal =
      numeroSeguro(
        equivalenteFila
          ?.consumo_equivalente_total
      );

    const consumoEquivalentePorMetro =
      metrosAvance > 0
        ? consumoEquivalenteTotal /
          metrosAvance
        : 0;

    const consumoEquivalentePorTonelada =
      toneladas > 0
        ? consumoEquivalenteTotal /
          toneladas
        : 0;

    const consumoPorExplosivo =
      Array.isArray(
        consumoResultado
      )
        ? consumoResultado.map(
            (fila: FilaDW) => ({
              explosivo:
                textoSeguro(
                  fila.explosivo
                ),

              cantidad_total:
                numeroSeguro(
                  fila.cantidad_total
                ),
            })
          )
        : [];

    const detalleConciliaciones =
      Array.isArray(
        detalleConciliacionResultado
      )
        ? detalleConciliacionResultado.map(
            (fila: FilaDW) => ({
              fecha:
                fila.fecha ?? null,

              explosivo:
                textoSeguro(
                  fila.explosivo
                ),

              lote:
                textoSeguro(
                  fila.lote
                ),

              unidad:
                textoSeguro(
                  fila.unidad
                ),

              stock_sistema:
                numeroSeguro(
                  fila.stock_sistema
                ),

              stock_fisico:
                numeroSeguro(
                  fila.stock_fisico
                ),

              diferencia:
                numeroSeguro(
                  fila.diferencia
                ),

              tipo_diferencia:
                textoSeguro(
                  fila.tipo_diferencia
                ),

              estado:
                textoSeguro(
                  fila.estado
                ),

              responsable:
                textoSeguro(
                  fila.responsable
                ),
            })
          )
        : [];

    return NextResponse.json({
      metadata: {
        titulo:
          "Reporte Mensual de Gestión de Explosivos",

        sistema:
          "MineBlast Control",

        empresa:
          "Holesteck Ltda.",

        faena:
          "Mina Tránsito",

        anio,

        mes,

        generado_en:
          new Date().toISOString(),

        // Antes era un texto fijo; ahora sale de los datos del período.
        tipo_datos: origen.clasificacion,
        origen_datos: origen,
      },

      kpi: {
        metros_avance:
          metrosAvance,

        toneladas:
          toneladas,

        disparos:
          numeroSeguro(
            resumenFila
              ?.disparos
          ),

        consumo_total:
          numeroSeguro(
            resumenFila
              ?.consumo_total
          ),

        costo_total_explosivos:
          numeroSeguro(
            resumenFila
              ?.costo_total_explosivos
          ),

        costo_por_metro:
          numeroSeguro(
            resumenFila
              ?.costo_por_metro
          ),

        costo_por_tonelada:
          numeroSeguro(
            resumenFila
              ?.costo_por_tonelada
          ),

        consumo_equivalente_total:
          consumoEquivalenteTotal,

        consumo_equivalente_por_metro:
          consumoEquivalentePorMetro,

        consumo_equivalente_por_tonelada:
          consumoEquivalentePorTonelada,
      },

      conciliacion: {
        conciliaciones_realizadas:
          numeroSeguro(
            conciliacionFila
              ?.conciliaciones_realizadas
          ),

        conciliaciones_correctas:
          numeroSeguro(
            conciliacionFila
              ?.conciliaciones_correctas
          ),

        conciliaciones_con_diferencia:
          numeroSeguro(
            conciliacionFila
              ?.conciliaciones_con_diferencia
          ),

        faltantes:
          numeroSeguro(
            conciliacionFila
              ?.faltantes
          ),

        sobrantes:
          numeroSeguro(
            conciliacionFila
              ?.sobrantes
          ),

        diferencia_absoluta_total:
          numeroSeguro(
            conciliacionFila
              ?.diferencia_absoluta_total
          ),

        porcentaje_conciliacion_correcta:
          numeroSeguro(
            conciliacionFila
              ?.porcentaje_conciliacion_correcta
          ),
      },

      consumo_por_explosivo:
        consumoPorExplosivo,

      detalle_conciliaciones:
        detalleConciliaciones,

      observaciones: [
        "Los precios de los explosivos son valores de ejemplo: el costo informado no corresponde a costos reales.",
        "Los factores de equivalencia son de ejemplo y deben ser confirmados por la empresa.",
        "El historial de prueba se informa separado de los registros reales ingresados en MineBlast Control.",
      ],
    });
  } catch (error) {
    console.error(
      "Error GET /api/reportes/mensual:",
      error
    );

    return NextResponse.json(
      {
        error:
          "No fue posible generar el reporte mensual.",

        detalle: detalleError(error),
      },
      {
        status: 500,
      }
    );
  }
}