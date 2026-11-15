#!/usr/bin/env python3
"""
MineBlast Control · Prueba de la carga del DW v2 (databricks/04_carga_dw_v2.sql)
sobre PostgreSQL 15+ como sustituto local de Databricks.

Qué hace (en una base PostgreSQL DESECHABLE que se crea y borra):
  1. Traduce a PostgreSQL el DDL de Databricks: operacional (03), staging (02)
     y dw_v2 (01), quitando COMMENT y cambiando tipos (STRING→TEXT, etc.).
  2. Carga en operacional lo que la aplicación envió a Databricks durante
     las pruebas de la API (archivo JSON de MINEBLAST_VOLCAR_DATABRICKS), con
     la misma regla del MERGE (por registro_uuid), más un vale de la v11 sin
     nro_linea ni cantidad_despachada (camino de compatibilidad).
  3. Carga precios y avance en staging.
  4. Ejecuta 04_carga_dw_v2.sql dos veces (idempotencia), luego registra un
     precio nuevo y lo ejecuta otra vez (SCD tipo 2), comprobando resultados.

Uso:
  python3 scripts/pruebas-dw-v2/probar_carga_postgres.py envios_databricks.json \
      --psql "psql -h localhost -p 5432 -U postgres" [--base mb_prueba_dw]
Requiere psql en el PATH. Sale con código 0 si todas las comprobaciones pasan.
"""
import argparse
import json
import os
import re
import shlex
import subprocess
import sys
from datetime import date

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DBX = os.path.join(RAIZ, "databricks")


def a_postgres(sql: str) -> str:
    sql = re.sub(r"--[^\n]*", "", sql)
    sql = re.sub(r"COMMENT\s+'(?:[^']|'')*'", "", sql)
    sql = re.sub(r"^\s*(USE|SHOW)\b[^;]*;", "", sql, flags=re.M | re.I)
    sql = re.sub(r"CREATE\s+VOLUME[^;]*;", "", sql, flags=re.I)
    sql = re.sub(r"\bSTRING\b", "TEXT", sql)
    sql = re.sub(r"\bTINYINT\b", "SMALLINT", sql)
    sql = re.sub(r"\bDOUBLE\b", "DOUBLE PRECISION", sql)
    return sql


def sentencias(sql: str):
    return [s.strip() for s in sql.split(";") if s.strip()]


class PG:
    def __init__(self, psql: str, base: str):
        self.cmd = shlex.split(psql)
        self.base = base

    def ejecutar(self, sql: str, base=None, salida=False):
        r = subprocess.run(
            self.cmd + ["-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t", "-F", "|", "-d", base or self.base],
            input=sql, capture_output=True, text=True,
        )
        if r.returncode != 0:
            raise RuntimeError(r.stderr.strip() + "\n--- SQL ---\n" + sql[:1500])
        return r.stdout if salida else None

    def filas(self, sql: str):
        out = self.ejecutar(sql, salida=True)
        return [l.split("|") for l in out.strip().splitlines() if l.strip()]


def preparar_esquemas(pg: PG):
    pg.ejecutar("CREATE SCHEMA operacional; CREATE SCHEMA staging; CREATE SCHEMA dw_v2;")
    op = a_postgres(open(os.path.join(DBX, "03_operacional_v2.sql"), encoding="utf-8").read())
    op = op.split("SELECT table_name")[0]
    pg.ejecutar("SET search_path = operacional;\n" + op.replace("CREATE SCHEMA IF NOT EXISTS operacional ;", ""))
    st = open(os.path.join(DBX, "02_ingesta_archivos.sql"), encoding="utf-8").read()
    bloques = re.findall(r"CREATE TABLE IF NOT EXISTS staging\.[^;]*;", st, flags=re.S)
    pg.ejecutar(a_postgres("\n".join(bloques)))
    dw = open(os.path.join(DBX, "01_crear_dw_v2.sql"), encoding="utf-8").read()
    dw = dw.split("INSERT INTO dim_fecha")[0]
    dw = re.sub(r"CREATE SCHEMA IF NOT EXISTS dw_v2[^;]*;", "", dw)
    pg.ejecutar("SET search_path = dw_v2;\n" + a_postgres(dw))
    pg.ejecutar("""
      SET search_path = dw_v2;
      INSERT INTO dim_fecha
      SELECT CAST(to_char(d, 'YYYYMMDD') AS INT), d::date, EXTRACT(YEAR FROM d), EXTRACT(QUARTER FROM d), EXTRACT(MONTH FROM d),
             to_char(d, 'TMmonth'), EXTRACT(WEEK FROM d), to_char(d, 'TMday'), EXTRACT(ISODOW FROM d) < 6
        FROM generate_series(DATE '2022-01-01', DATE '2027-12-31', INTERVAL '1 day') d;
    """)


def lit(v):
    if v is None or v == "":
        return "NULL"
    return "'" + str(v).replace("'", "''") + "'"


def cargar_operacional(pg: PG, envios):
    ultimo = {}
    for e in envios:
        m = re.match(r"MERGE(?: WITH SCHEMA EVOLUTION)? INTO mineblast\.operacional\.(\w+)", e["sql"])
        if not m or not e.get("params"):
            continue
        tabla = m.group(1)
        if tabla == "explosivos":
            p = e["params"]
            i = 0
            while f"n{i}" in p:
                ultimo[(tabla, p[f"n{i}"])] = {"nombre": p[f"n{i}"], "familia": p[f"f{i}"], "unidad": p[f"u{i}"]}
                i += 1
        else:
            ultimo[(tabla, e["params"]["registro_uuid"])] = e["params"]
    n = 0
    for (tabla, _), p in ultimo.items():
        cols = list(p.keys())
        pg.ejecutar(
            f"INSERT INTO operacional.{tabla} ({', '.join(cols)}) VALUES ({', '.join(lit(p[c]) for c in cols)});"
        )
        n += 1
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("envios")
    ap.add_argument("--psql", default="psql")
    ap.add_argument("--base", default="mb_prueba_dw_v2")
    a = ap.parse_args()
    envios = json.load(open(a.envios, encoding="utf-8"))
    pg = PG(a.psql, a.base)
    pg.ejecutar(f"DROP DATABASE IF EXISTS {a.base};", base="postgres")
    pg.ejecutar(f"CREATE DATABASE {a.base};", base="postgres")
    fallos = []

    def comprobar(nombre, ok, detalle=""):
        print(f"{'✔' if ok else '✖'} {nombre}{(' · ' + detalle) if detalle else ''}")
        if not ok:
            fallos.append(nombre)

    try:
        preparar_esquemas(pg)
        n = cargar_operacional(pg, envios)
        print(f"· {n} registros cargados en operacional desde {os.path.basename(a.envios)}")
        hoy = date.today().isoformat()
        # Vale de la v11: línea sin nro_linea ni cantidad_despachada (se deriva del estado DESPACHADO).
        pg.ejecutar(f"""
          INSERT INTO operacional.vales (registro_uuid, numero_vale, fecha_vale, turno, sector, labor, nivel, estado, fuente_origen)
          VALUES ('leg-vale-1', 'V11-LEGADO', DATE '2026-10-03', 'NOCHE', NULL, 'Galería 5', 'N-200', 'DESPACHADO', 'MINEBLAST_APP');
          INSERT INTO operacional.vale_detalle (registro_uuid, vale_uuid, explosivo, cantidad, unidad, lote, creado_en)
          VALUES ('leg-lin-1', 'leg-vale-1', 'Emulnor 3000', 50, 'KG', 'LEG-EMU', TIMESTAMP '2026-10-03 08:00:00'),
                 ('leg-lin-2', 'leg-vale-1', 'EMULNOR 3000', 30, 'KG', 'LEG-EMU', TIMESTAMP '2026-10-03 08:05:00');
          INSERT INTO staging.precios_factores VALUES
            ('EMULNOR 3000', 1850.00, 1.0000, DATE '2026-11-01', 'precios_factores_2026-11.csv', CURRENT_TIMESTAMP),
            ('PENTEX CILINDRICO 225', 3200.00, 0.5000, DATE '2026-01-01', 'precios_factores_2026-11.csv', CURRENT_TIMESTAMP);
          INSERT INTO staging.avance_produccion VALUES
            (DATE '2026-11-02', 'GAL-120', 'SECTOR NORTE', 'N-480', 'Día', 'D-0001', 3.20, 145.50, 6, 'avance.csv', CURRENT_TIMESTAMP),
            (DATE '2026-11-02', 'GAL-122', 'SECTOR NORTE', 'N-480', 'Noche', 'D-0002', 3.10, 138.00, 6, 'avance.csv', CURRENT_TIMESTAMP);
        """)
        carga = a_postgres(open(os.path.join(DBX, "04_carga_dw_v2.sql"), encoding="utf-8").read()).replace("mineblast.", "")
        partes = sentencias(carga)
        control = partes[-1]
        cuerpo = ";\n".join(partes[:-1]) + ";"

        pg.ejecutar("BEGIN;\n" + cuerpo + "\nCOMMIT;")
        foto1 = pg.filas("SELECT * FROM dw_v2.fact_consumo_explosivos ORDER BY numero_vale, nro_linea")
        conc1 = pg.filas("SELECT * FROM dw_v2.fact_conciliacion_inventario ORDER BY 1, 3")
        pg.ejecutar("BEGIN;\n" + cuerpo + "\nCOMMIT;")
        foto2 = pg.filas("SELECT * FROM dw_v2.fact_consumo_explosivos ORDER BY numero_vale, nro_linea")
        conc2 = pg.filas("SELECT * FROM dw_v2.fact_conciliacion_inventario ORDER BY 1, 3")
        comprobar("DW01 segunda carga idéntica (idempotente, sin duplicados)", foto1 == foto2 and conc1 == conc2, f"{len(foto1)} líneas, {len(conc1)} conciliaciones")

        ctl = {k: int(v) for k, v in pg.filas(control)}
        comprobar("DW02 toda línea despachada tiene su hecho", ctl["lineas_despachadas_sin_hecho"] == 0)
        comprobar("DW03 una sola versión vigente por explosivo", ctl["explosivos_con_dos_versiones_vigentes"] == 0)
        comprobar("DW04 sin consumo neto negativo", ctl["consumo_neto_negativo"] == 0)

        f = pg.filas("""SELECT f.numero_vale, f.nro_linea, e.codigo, f.cantidad_despachada, f.cantidad_devuelta, f.consumo_neto,
                               f.costo_clp, f.cantidad_equivalente, l.labor, COALESCE(l.nivel,''), l.sector, f.turno_key
                          FROM dw_v2.fact_consumo_explosivos f JOIN dw_v2.dim_explosivo e USING (explosivo_key)
                          JOIN dw_v2.dim_labor l USING (labor_key) ORDER BY 1, 2""")
        app = [r for r in f if r[0].startswith("V-")]
        uno = next((r for r in app if r[1] == "1" and r[2] == "EMULNOR 3000"), None)
        comprobar("DW05 consumo neto = despachado − devuelto (120 − 20 = 100)", bool(uno) and float(uno[5]) == 100.0, str(uno[3:6]) if uno else "sin fila")
        comprobar("DW06 costo = neto × precio vigente (100 × 1850 = 185000)", bool(uno) and float(uno[6]) == 185000.0, uno[6] if uno else "")
        dos = next((r for r in app if r[1] == "2"), None)
        comprobar("DW07 equivalente = neto × factor (10 × 0,5 = 5)", bool(dos) and float(dos[7]) == 5.0, dos[7] if dos else "")
        comprobar("DW08 labor con nivel y sector (O'HIGGINS 2 / N-120 / SECTOR NORTE)", bool(uno) and uno[8:11] == ["O'HIGGINS 2", "N-120", "SECTOR NORTE"], str(uno[8:11]) if uno else "")
        leg = [r for r in f if r[0] == "V11-LEGADO"]
        comprobar("DW09 vale v11: líneas numeradas 1 y 2, despachado = cantidad, sector SIN SECTOR",
                  [r[1] for r in leg] == ["1", "2"] and [float(r[3]) for r in leg] == [50.0, 30.0] and leg[0][10] == "SIN SECTOR" and leg[0][11] == "2",
                  str([(r[1], r[3]) for r in leg]))
        fam = pg.filas("SELECT familia, unidad FROM dw_v2.dim_explosivo WHERE codigo = 'PENTEX CILINDRICO 225' AND es_actual")
        comprobar("DW10 familia y unidad desde el catálogo de la aplicación", fam == [["Booster", "UN"]], str(fam))
        prov = pg.filas("SELECT proveedor FROM dw_v2.dim_lote WHERE explosivo_codigo = 'EMULNOR 3000' AND codigo_lote LIKE 'EMU-%'")
        comprobar("DW11 lote con proveedor del ingreso", prov == [["Proveedor de Prueba S.A."]], str(prov))
        cc = pg.filas("SELECT diferencia, con_ajuste FROM dw_v2.fact_conciliacion_inventario c JOIN dw_v2.dim_lote l USING (lote_key) WHERE l.explosivo_codigo = 'EMULNOR 3000' AND l.codigo_lote LIKE 'EMU-%'")
        comprobar("DW12 conciliación con diferencia −5 y ajuste", cc == [["-5.000", "t"]], str(cc))
        pc = pg.filas("SELECT COUNT(*) FROM dw_v2.fact_conciliacion_inventario c JOIN dw_v2.dim_lote l USING (lote_key) WHERE l.codigo_lote LIKE 'PEN-%'")
        comprobar("DW13 instantánea: un conteo por lote y día (dos conteos PENTEX → 1 fila, el último)", pc == [["1"]], str(pc))
        dsp = pg.filas("SELECT d.disparo_id, d.turno_key, d.metros_avance, p.toneladas FROM dw_v2.fact_disparo d JOIN dw_v2.fact_produccion p USING (fecha_key, labor_key, turno_key, origen_key, disparo_id) ORDER BY 1")
        comprobar("DW14 disparo y producción desde la planilla (turno Día/Noche)", dsp == [["D-0001", "1", "3.20", "145.50"], ["D-0002", "2", "3.10", "138.00"]], str(dsp))

        # SCD 2: nuevo precio con vigencia hoy → la línea de hoy toma la nueva versión y no se duplica.
        pg.ejecutar(f"INSERT INTO staging.precios_factores VALUES ('EMULNOR 3000', 2000.00, 1.0000, DATE '{hoy}', 'precios_nuevos.csv', CURRENT_TIMESTAMP + INTERVAL '1 minute');")
        pg.ejecutar("BEGIN;\n" + cuerpo + "\nCOMMIT;")
        ver = pg.filas("SELECT precio_unitario_clp, vigente_desde, vigente_hasta, es_actual FROM dw_v2.dim_explosivo WHERE codigo = 'EMULNOR 3000' ORDER BY vigente_desde")
        comprobar("DW15 SCD 2: versión anterior cerrada y nueva vigente", len(ver) == 2 and ver[0][3] == "f" and ver[1][3] == "t" and ver[1][0] == "2000.00", str(ver))
        f3 = pg.filas("SELECT COUNT(*), SUM(CASE WHEN costo_clp = 200000 THEN 1 ELSE 0 END) FROM dw_v2.fact_consumo_explosivos f JOIN dw_v2.dim_explosivo e USING (explosivo_key) WHERE f.numero_vale = (SELECT numero_vale FROM dw_v2.fact_consumo_explosivos WHERE numero_vale LIKE 'V-%' ORDER BY 1 LIMIT 1) AND e.codigo = 'EMULNOR 3000'")
        comprobar("DW16 la línea de hoy se recalcula con el precio nuevo sin duplicarse (100 × 2000)", f3 == [["1", "1"]], str(f3))
        leg2 = pg.filas("SELECT costo_clp FROM dw_v2.fact_consumo_explosivos WHERE numero_vale = 'V11-LEGADO' ORDER BY nro_linea")
        comprobar("DW17 la línea histórica conserva el precio de su fecha (50 × 1850)", leg2[:1] == [["92500.00"]], str(leg2))

        # Controles V06 que usa el IT runner (scripts/pruebas-dw/sql/06_dw_v2.sql): deben dar 0.
        v06 = open(os.path.join(RAIZ, "scripts", "pruebas-dw", "sql", "06_dw_v2.sql"), encoding="utf-8").read()
        consultas = sentencias(a_postgres(v06).replace("mineblast.", ""))
        ceros = []
        for q in consultas[:-1]:  # la última (V06.7) es informativa
            for fila in pg.filas(q):
                ceros += [int(x) for x in fila]
        comprobar("DW18 controles V06.1–V06.6 del IT runner en 0", len(consultas) == 7 and all(x == 0 for x in ceros), str(ceros))
    finally:
        if not os.environ.get("MINEBLAST_CONSERVAR_BASE"):
            pg.ejecutar(f"DROP DATABASE IF EXISTS {a.base};", base="postgres")

    print(f"\n{18 - len(fallos)}/18 comprobaciones correctas")
    sys.exit(1 if fallos else 0)


if __name__ == "__main__":
    main()
