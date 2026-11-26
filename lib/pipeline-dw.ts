import { queryDatabricks } from "@/lib/databricks";



export async function procesarDataWarehouse() {

  try {

    /*

     * =====================================================

     * 1. DIMENSIÓN SECTOR

     * =====================================================

     */



    await queryDatabricks(`

      INSERT INTO mineblast.dw.dim_sector



      SELECT

        (

          SELECT COALESCE(MAX(sector_key), 0)

          FROM mineblast.dw.dim_sector

        )

        +

        ROW_NUMBER() OVER (

          ORDER BY nuevos.sector

        ) AS sector_key,



        nuevos.sector



      FROM (

        SELECT DISTINCT

          UPPER(TRIM(sector)) AS sector



        FROM mineblast.operacional.vales



        WHERE sector IS NOT NULL

          AND TRIM(sector) <> ''

      ) nuevos



      LEFT JOIN mineblast.dw.dim_sector existente

        ON UPPER(TRIM(existente.sector))

         = UPPER(TRIM(nuevos.sector))



      WHERE existente.sector_key IS NULL

    `);



    /*

     * =====================================================

     * 2. DIMENSIÓN TURNO

     * =====================================================

     */



    await queryDatabricks(`

      INSERT INTO mineblast.dw.dim_turno



      SELECT

        (

          SELECT COALESCE(MAX(turno_key), 0)

          FROM mineblast.dw.dim_turno

        )

        +

        ROW_NUMBER() OVER (

          ORDER BY nuevos.turno

        ) AS turno_key,



        nuevos.turno



      FROM (

        SELECT DISTINCT

          UPPER(TRIM(turno)) AS turno



        FROM mineblast.operacional.vales



        WHERE turno IS NOT NULL

          AND TRIM(turno) <> ''

      ) nuevos



      LEFT JOIN mineblast.dw.dim_turno existente

        ON UPPER(TRIM(existente.turno))

         = UPPER(TRIM(nuevos.turno))



      WHERE existente.turno_key IS NULL

    `);



    /*

     * =====================================================

     * 3. DIMENSIÓN EXPLOSIVO

     * =====================================================

     */



    await queryDatabricks(`

      INSERT INTO mineblast.dw.dim_explosivo



      SELECT

        (

          SELECT COALESCE(MAX(explosivo_key), 0)

          FROM mineblast.dw.dim_explosivo

        )

        +

        ROW_NUMBER() OVER (

          ORDER BY nuevos.explosivo

        ) AS explosivo_key,



        nuevos.explosivo



      FROM (

        SELECT DISTINCT

          UPPER(TRIM(explosivo)) AS explosivo



        FROM mineblast.operacional.vale_detalle



        WHERE explosivo IS NOT NULL

          AND TRIM(explosivo) <> ''



        UNION



        SELECT DISTINCT

          UPPER(TRIM(explosivo)) AS explosivo



        FROM mineblast.operacional.conciliaciones



        WHERE explosivo IS NOT NULL

          AND TRIM(explosivo) <> ''

      ) nuevos



      LEFT JOIN mineblast.dw.dim_explosivo existente

        ON UPPER(TRIM(existente.explosivo))

         = UPPER(TRIM(nuevos.explosivo))



      WHERE existente.explosivo_key IS NULL

    `);



    /*

     * =====================================================

     * 4. DIMENSIÓN LABOR

     * =====================================================

     */



    await queryDatabricks(`

      INSERT INTO mineblast.dw.dim_labor



      SELECT

        (

          SELECT COALESCE(MAX(labor_key), 0)

          FROM mineblast.dw.dim_labor

        )

        +

        ROW_NUMBER() OVER (

          ORDER BY

            nuevos.sector,

            nuevos.labor,

            nuevos.nivel

        ) AS labor_key,



        nuevos.sector,

        nuevos.labor,

        nuevos.nivel



      FROM (

        SELECT DISTINCT

          UPPER(TRIM(sector)) AS sector,

          UPPER(TRIM(labor)) AS labor,

          TRIM(nivel) AS nivel



        FROM mineblast.operacional.vales



        WHERE labor IS NOT NULL

          AND TRIM(labor) <> ''

      ) nuevos



      LEFT JOIN mineblast.dw.dim_labor existente

        ON UPPER(

             TRIM(

               COALESCE(existente.sector, '')

             )

           )

         =

           UPPER(

             TRIM(

               COALESCE(nuevos.sector, '')

             )

           )



       AND UPPER(TRIM(existente.labor))

         =

           UPPER(TRIM(nuevos.labor))



       AND UPPER(

             TRIM(

               COALESCE(existente.nivel, '')

             )

           )

         =

           UPPER(

             TRIM(

               COALESCE(nuevos.nivel, '')

             )

           )



      WHERE existente.labor_key IS NULL

    `);



    /*

     * =====================================================

     * 5. DIMENSIÓN FECHA

     * =====================================================

     */



    await queryDatabricks(`

      INSERT INTO mineblast.dw.dim_fecha



      SELECT

        CAST(

          date_format(

            nuevas.fecha,

            'yyyyMMdd'

          )

          AS INT

        ) AS fecha_key,



        nuevas.fecha,



        YEAR(nuevas.fecha)

          AS anio,



        QUARTER(nuevas.fecha)

          AS trimestre,



        MONTH(nuevas.fecha)

          AS numero_mes,



        date_format(

          nuevas.fecha,

          'MMMM'

        ) AS mes,



        DAY(nuevas.fecha)

          AS dia,



        WEEKOFYEAR(nuevas.fecha)

          AS semana,



        dayofweek(nuevas.fecha)

          AS dia_semana_numero,



        date_format(

          nuevas.fecha,

          'EEEE'

        ) AS dia_semana



      FROM (

        SELECT DISTINCT

          fecha_vale AS fecha



        FROM mineblast.operacional.vales



        WHERE fecha_vale IS NOT NULL



        UNION



        SELECT DISTINCT

          fecha



        FROM mineblast.operacional.conciliaciones



        WHERE fecha IS NOT NULL

      ) nuevas



      LEFT JOIN mineblast.dw.dim_fecha existente

        ON existente.fecha = nuevas.fecha



      WHERE existente.fecha_key IS NULL

    `);



    /*

     * =====================================================

     * 6. CAPA OPERACIONAL -> FACT_CONSUMO_EXPLOSIVOS

     * =====================================================

     */



    await queryDatabricks(`

      MERGE INTO

        mineblast.dw.fact_consumo_explosivos AS destino



      USING (

        SELECT

          (

            SELECT COALESCE(

              MAX(consumo_key),

              0

            )

            FROM mineblast.dw.fact_consumo_explosivos

          )

          +

          ROW_NUMBER() OVER (

            ORDER BY d.registro_uuid

          ) AS nuevo_consumo_key,



          d.registro_uuid

            AS vale_id,



          v.numero_vale,



          CAST(NULL AS STRING)

            AS disparo_id,



          df.fecha_key,



          dl.labor_key,



          dt.turno_key,



          ds.sector_key,



          de.explosivo_key,



          UPPER(TRIM(v.tipo))

            AS tipo,



          UPPER(TRIM(v.tipo_diagrama))

            AS tipo_diagrama,



          -- RNF09: el DW no guarda datos personales. El nombre de quien
          -- firma queda solo en la capa operacional (trazable por vale_id).
          CAST(NULL AS STRING)

            AS firma_supervisor,



          CAST(d.cantidad AS DOUBLE)

            AS cantidad,



          -- Lo sembrado para demostración (fuente_origen SINTETICO_*) nunca se clasifica como operacional.
          CASE WHEN UPPER(COALESCE(v.fuente_origen, '')) LIKE 'SINTETICO%'
               THEN 'SINTETICO_DEMO' ELSE 'OPERACIONAL_MINEBLAST' END

            AS tipo_dato



        FROM mineblast.operacional.vale_detalle d



        INNER JOIN mineblast.operacional.vales v

          ON d.vale_uuid = v.registro_uuid



        LEFT JOIN mineblast.dw.dim_fecha df

          ON df.fecha = v.fecha_vale



        LEFT JOIN mineblast.dw.dim_labor dl

          ON UPPER(TRIM(dl.labor))

           =

             UPPER(TRIM(v.labor))



         AND UPPER(

               TRIM(

                 COALESCE(dl.sector, '')

               )

             )

           =

             UPPER(

               TRIM(

                 COALESCE(v.sector, '')

               )

             )



         AND UPPER(

               TRIM(

                 COALESCE(dl.nivel, '')

               )

             )

           =

             UPPER(

               TRIM(

                 COALESCE(v.nivel, '')

               )

             )



        LEFT JOIN mineblast.dw.dim_turno dt

          ON UPPER(TRIM(dt.turno))

           =

             UPPER(TRIM(v.turno))



        LEFT JOIN mineblast.dw.dim_sector ds

          ON UPPER(TRIM(ds.sector))

           =

             UPPER(TRIM(v.sector))



        LEFT JOIN mineblast.dw.dim_explosivo de

          ON UPPER(TRIM(de.explosivo))

           =

             UPPER(TRIM(d.explosivo))



        WHERE d.registro_uuid IS NOT NULL



          AND d.cantidad IS NOT NULL



          AND CAST(d.cantidad AS DOUBLE) > 0

      ) AS origen



      ON destino.vale_id =

         origen.vale_id



      WHEN MATCHED THEN

        UPDATE SET

          destino.numero_vale =

            origen.numero_vale,



          destino.disparo_id =

            origen.disparo_id,



          destino.fecha_key =

            origen.fecha_key,



          destino.labor_key =

            origen.labor_key,



          destino.turno_key =

            origen.turno_key,



          destino.sector_key =

            origen.sector_key,



          destino.explosivo_key =

            origen.explosivo_key,



          destino.tipo =

            origen.tipo,



          destino.tipo_diagrama =

            origen.tipo_diagrama,



          destino.firma_supervisor =

            origen.firma_supervisor,



          destino.cantidad =

            origen.cantidad,



          destino.tipo_dato =

            origen.tipo_dato



      WHEN NOT MATCHED THEN

        INSERT (

          consumo_key,

          vale_id,

          numero_vale,

          disparo_id,

          fecha_key,

          labor_key,

          turno_key,

          sector_key,

          explosivo_key,

          tipo,

          tipo_diagrama,

          firma_supervisor,

          cantidad,

          tipo_dato

        )



        VALUES (

          origen.nuevo_consumo_key,

          origen.vale_id,

          origen.numero_vale,

          origen.disparo_id,

          origen.fecha_key,

          origen.labor_key,

          origen.turno_key,

          origen.sector_key,

          origen.explosivo_key,

          origen.tipo,

          origen.tipo_diagrama,

          origen.firma_supervisor,

          origen.cantidad,

          origen.tipo_dato

        )

    `);



    /*

     * =====================================================

     * 7. CAPA OPERACIONAL -> FACT_CONCILIACIONES_INVENTARIO

     * =====================================================

     */



    await queryDatabricks(`

      MERGE INTO

        mineblast.dw.fact_conciliaciones_inventario

        AS destino



      USING (

        SELECT

          (

            SELECT COALESCE(

              MAX(conciliacion_key),

              0

            )

            FROM mineblast.dw.fact_conciliaciones_inventario

          )

          +

          ROW_NUMBER() OVER (

            ORDER BY c.registro_uuid

          ) AS nueva_conciliacion_key,



          c.registro_uuid,



          df.fecha_key,



          de.explosivo_key,



          UPPER(TRIM(c.lote))

            AS lote,



          UPPER(TRIM(c.unidad))

            AS unidad,



          CAST(c.stock_sistema AS DOUBLE)

            AS stock_sistema,



          CAST(c.stock_fisico AS DOUBLE)

            AS stock_fisico,



          CAST(c.diferencia AS DOUBLE)

            AS diferencia,



          /*
           * D13: el nombre de quien contó no se copia al DW (minimización de
           * datos personales, Ley 19.628/21.719). La trazabilidad a la persona
           * queda en la base operacional y en la auditoría.
           */
          CAST(NULL AS STRING)

            AS responsable,



          TRIM(c.observacion)

            AS observacion,



          UPPER(TRIM(c.estado))

            AS estado,



          CAST(c.ajuste_generado AS INT)

            AS ajuste_generado,



          c.fuente_origen,



          CASE WHEN UPPER(COALESCE(c.fuente_origen, '')) LIKE 'SINTETICO%'
               THEN 'SINTETICO_DEMO' ELSE 'OPERACIONAL_MINEBLAST' END

            AS tipo_dato



        FROM mineblast.operacional.conciliaciones c



        LEFT JOIN mineblast.dw.dim_fecha df

          ON df.fecha = c.fecha



        LEFT JOIN mineblast.dw.dim_explosivo de

          ON UPPER(TRIM(de.explosivo))

           =

             UPPER(TRIM(c.explosivo))



        WHERE c.registro_uuid IS NOT NULL



          AND c.fecha IS NOT NULL



          AND c.explosivo IS NOT NULL



          AND c.lote IS NOT NULL



          AND c.stock_sistema IS NOT NULL



          AND c.stock_fisico IS NOT NULL



          AND c.diferencia IS NOT NULL

      ) AS origen



      ON destino.registro_uuid =

         origen.registro_uuid



      WHEN MATCHED THEN

        UPDATE SET

          destino.fecha_key =

            origen.fecha_key,



          destino.explosivo_key =

            origen.explosivo_key,



          destino.lote =

            origen.lote,



          destino.unidad =

            origen.unidad,



          destino.stock_sistema =

            origen.stock_sistema,



          destino.stock_fisico =

            origen.stock_fisico,



          destino.diferencia =

            origen.diferencia,



          destino.responsable =

            origen.responsable,



          destino.observacion =

            origen.observacion,



          destino.estado =

            origen.estado,



          destino.ajuste_generado =

            origen.ajuste_generado,



          destino.fuente_origen =

            origen.fuente_origen,



          destino.tipo_dato =

            origen.tipo_dato



      WHEN NOT MATCHED THEN

        INSERT (

          conciliacion_key,

          registro_uuid,

          fecha_key,

          explosivo_key,

          lote,

          unidad,

          stock_sistema,

          stock_fisico,

          diferencia,

          responsable,

          observacion,

          estado,

          ajuste_generado,

          fuente_origen,

          tipo_dato

        )



        VALUES (

          origen.nueva_conciliacion_key,

          origen.registro_uuid,

          origen.fecha_key,

          origen.explosivo_key,

          origen.lote,

          origen.unidad,

          origen.stock_sistema,

          origen.stock_fisico,

          origen.diferencia,

          origen.responsable,

          origen.observacion,

          origen.estado,

          origen.ajuste_generado,

          origen.fuente_origen,

          origen.tipo_dato

        )

    `);



    return {

      estado: "OK",



      mensaje:

        "Data Warehouse dimensional actualizado correctamente.",

    };

  } catch (error) {

    console.error(

      "Error procesando Data Warehouse dimensional:",

      error

    );



    throw error;

  }

}