/*
 * MineBlast Control · Pruebas unitarias de funciones críticas (U01–U10)
 * Ejecutar desde la carpeta del proyecto: npm run prueba:unitarias
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fechaLocalISO, marcaLocal } from "../../lib/fechas";
import {
  base32,
  cifrar,
  codigoTotp,
  descifrar,
  firmarSesion,
  hashPassword,
  necesitaRehash,
  leerSesionFirmada,
  validarPoliticaPassword,
  verificarPassword,
  verificarTotp,
} from "../../lib/seguridad";
import { consumir } from "../../lib/limite";
import { problemaEnEntrada } from "../../lib/validacion";
import { scryptSync, randomBytes } from "node:crypto";
import { traducirParaPostgres } from "../../lib/sql-dialecto";
import { esCorreoValido, escapar } from "../../lib/correo";
import { obtenerPermisos, esRolValido } from "../../lib/usuarios";
import { nombreAccion } from "../../lib/textos";

test("U01 fechaLocalISO usa el calendario local, no UTC", () => {
  const d = new Date(2026, 9, 26, 22, 30); // 26-10-2026 22:30 hora local
  assert.equal(fechaLocalISO(d), "2026-10-26");
});

test("U02 marcaLocal convierte la marca UTC de SQLite y tolera vacíos", () => {
  assert.equal(marcaLocal(null), "—");
  assert.match(marcaLocal("2026-10-27 01:20:03"), /26-10-(20)?26/); // 01:20 UTC = 22:20 del 26-10 en Chile
});

test("U03 hashPassword usa sal: dos hash de la misma clave difieren y ambos verifican", () => {
  const a = hashPassword("Explosivo2026"), b = hashPassword("Explosivo2026");
  assert.notEqual(a, b);
  assert.ok(verificarPassword("Explosivo2026", a) && verificarPassword("Explosivo2026", b));
  assert.equal(verificarPassword("explosivo2026", a), false);
});

test("U04 política NIST: largo mínimo 12, claves prohibidas, sin el usuario, sin reglas de composición", () => {
  assert.ok(validarPoliticaPassword("corta1", "ana"));
  assert.ok(validarPoliticaPassword("Mineblast2026!", "ana"));
  assert.ok(validarPoliticaPassword("polvorin2026xx", "polvorin"));
  assert.ok(validarPoliticaPassword("aaaaaaaaaaaaaa", "ana"));
  assert.ok(validarPoliticaPassword("qwertyuiopasdf", "ana"));
  assert.equal(validarPoliticaPassword("solamenteletras", "ana"), null); // NIST: no se exigen números ni símbolos
  assert.equal(validarPoliticaPassword("Tronadura2026 nivel 480", "ana"), null);
});

test("U05 la sesión firmada se lee y una alterada se rechaza", () => {
  const tok = firmarSesion({ sid: "s1", uid: "USR-001", exp: Math.floor(Date.now() / 1000) + 60 } as never);
  assert.ok(leerSesionFirmada(tok));
  const [cuerpo, firma] = tok.split(".");
  const alterado = `${cuerpo}.${firma[0] === "A" ? "B" : "A"}${firma.slice(1)}`;
  assert.equal(leerSesionFirmada(alterado), null);
  assert.equal(leerSesionFirmada(undefined), null);
});

test("U06 validación de correo", () => {
  assert.ok(esCorreoValido("maria.rojas@holesteck.cl"));
  for (const malo of ["maria", "a@b", "a b@c.cl", "<x>@c.cl"]) assert.equal(esCorreoValido(malo), false, malo);
});

test("U07 escapar neutraliza HTML en los correos", () => {
  assert.equal(escapar('<b>"x"&</b>').includes("<"), false);
});

test("U08 separación de funciones en la matriz de roles", () => {
  assert.ok(obtenerPermisos("JEFE_TURNO").includes("CREAR_VALE"));
  assert.equal(obtenerPermisos("JEFE_TURNO").includes("DESPACHAR_VALE"), false);
  assert.ok(obtenerPermisos("POLVORIN").includes("DESPACHAR_VALE"));
  assert.ok(obtenerPermisos("SUPERVISOR").includes("GENERAR_AJUSTE"));
  assert.equal(obtenerPermisos("POLVORIN").includes("GENERAR_AJUSTE"), false);
});

test("U09 solo se aceptan los 4 roles definidos", () => {
  for (const r of ["JEFE_TURNO", "POLVORIN", "SUPERVISOR", "ADMINISTRADOR"]) assert.ok(esRolValido(r));
  assert.equal(esRolValido("ROOT"), false);
});

test("U10 la auditoría muestra acciones en lenguaje del negocio", () => {
  assert.notEqual(nombreAccion("DESPACHAR_VALE"), "DESPACHAR_VALE");
});

test("U11 TOTP reproduce los vectores de prueba del RFC 6238 (SHA-1)", () => {
  const s = base32(Buffer.from("12345678901234567890"));
  assert.equal(codigoTotp(s, Math.floor(59 / 30)), "287082");
  assert.equal(codigoTotp(s, Math.floor(1111111109 / 30)), "081804");
  assert.equal(codigoTotp(s, Math.floor(2000000000 / 30)), "279037");
});

test("U12 TOTP acepta ±1 paso y rechaza códigos repetidos o ajenos", () => {
  const s = base32(Buffer.from("12345678901234567890"));
  const t = 1_700_000_000_000;
  const paso = Math.floor(t / 30000);
  assert.equal(verificarTotp(s, codigoTotp(s, paso), null, t), paso);
  assert.equal(verificarTotp(s, codigoTotp(s, paso - 1), null, t), paso - 1);
  assert.equal(verificarTotp(s, codigoTotp(s, paso + 3), null, t), null);
  assert.equal(verificarTotp(s, codigoTotp(s, paso), paso, t), null); // ya usado
  assert.equal(verificarTotp(s, "12a456", null, t), null);
});

test("U13 cifrado AES-256-GCM: ida y vuelta, y un texto alterado se rechaza", () => {
  const c = cifrar("JBSWY3DPEHPK3PXP");
  assert.ok(c.startsWith("v1:") && !c.includes("JBSWY3DPEHPK3PXP"));
  assert.equal(descifrar(c), "JBSWY3DPEHPK3PXP");
  const partes = c.split(":");
  partes[3] = Buffer.from("otro").toString("base64");
  assert.throws(() => descifrar(partes.join(":")));
});

test("U14 límite de solicitudes: 10 por minuto y se libera al cambiar la ventana", () => {
  const lim = { maximo: 10, ventanaMs: 60_000 };
  const t = 1_000_000;
  for (let i = 0; i < 10; i++) assert.equal(consumir("ip-u14", lim, t + i), 0);
  assert.ok(consumir("ip-u14", lim, t + 20) > 0);
  assert.equal(consumir("ip-u14", lim, t + 60_001), 0);
});

test("U15 traducción a PostgreSQL: marcadores, textos entre comillas y alias camelCase", () => {
  assert.equal(
    traducirParaPostgres("SELECT COUNT(*) AS totalVales FROM vales WHERE estado = '¿?' AND id = ? AND lote = ?"),
    `SELECT COUNT(*) AS "totalVales" FROM vales WHERE estado = '¿?' AND id = $1 AND lote = $2`
  );
  assert.match(traducirParaPostgres("UPDATE x SET y = CURRENT_TIMESTAMP"), /to_char\(now\(\) AT TIME ZONE 'UTC'/);
});

test("U16 scrypt con parámetros OWASP; hash antiguo se acepta y se marca para actualizar", () => {
  const nuevo = hashPassword("frase larga de prueba");
  assert.match(nuevo, /^scrypt\$32768\.8\.3\$/);
  assert.equal(necesitaRehash(nuevo), false);
  const sal = randomBytes(16);
  const antiguo = `scrypt$16384$${sal.toString("base64")}$${scryptSync("frase larga de prueba", sal, 64, { N: 16384 }).toString("base64")}`;
  assert.ok(verificarPassword("frase larga de prueba", antiguo));
  assert.equal(necesitaRehash(antiguo), true);
  assert.equal(verificarPassword("otra", antiguo), false);
  assert.equal(verificarPassword("x", "scrypt$99999999.8.3$AAAA$AAAA"), false); // parámetros fuera de rango
});

test("U17 validación de entradas: largo, listas, anidación, control y __proto__", () => {
  assert.equal(problemaEnEntrada({ a: "texto normal", b: [1, 2, 3] }), null);
  assert.ok(problemaEnEntrada({ a: "x".repeat(501) }));
  assert.ok(problemaEnEntrada({ a: Array.from({ length: 101 }, () => 1) }));
  assert.ok(problemaEnEntrada({ a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }));
  assert.ok(problemaEnEntrada({ a: "nulo\u0000" }));
  assert.ok(problemaEnEntrada(JSON.parse('{"__proto__": {"admin": true}}')));
  assert.ok(problemaEnEntrada({ n: Infinity }));
});

