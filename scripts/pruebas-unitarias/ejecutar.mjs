// Compila las pruebas unitarias con esbuild y las ejecuta con node --test.
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path"; import fs from "node:fs"; import os from "node:os";
import { fileURLToPath } from "node:url";
// D16: fileURLToPath convierte bien rutas de Windows (C:\\...) y con espacios o tildes.
const aqui = path.dirname(fileURLToPath(import.meta.url));
const req = createRequire(path.join(aqui, "..", "..", "package.json"));
const { build } = req(process.env.ESBUILD_PATH || "esbuild");
const salida = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mb-unit-")), "unitarias.test.cjs");
await build({ entryPoints: [path.join(aqui, "unitarias.test.ts")], bundle: true, platform: "node", format: "cjs", outfile: salida, external: ["better-sqlite3", "pg", "@databricks/sql"], alias: { "@": path.join(aqui, "..", "..") }, logLevel: "error" });
process.env.MINEBLAST_SESSION_SECRET ||= "secreto-de-prueba-unitaria-0123456789abcdef";
const nodeModules = path.join(aqui, "..", "..", "node_modules");
const NODE_PATH = [nodeModules, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
const r = spawnSync(process.execPath, ["--test", "--test-reporter=spec", salida], { stdio: "inherit", cwd: path.dirname(salida), env: { ...process.env, NODE_PATH } });
process.exit(r.status ?? 1);
