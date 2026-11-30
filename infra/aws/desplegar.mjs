/*
 * Construye la imagen, la sube a Amazon ECR y crea o actualiza el servicio
 * de Amazon ECS Express Mode. Funciona en Windows, macOS y Linux.
 *
 * Requisitos: Docker Desktop y AWS CLI v2 autenticada (aws configure o aws sso login).
 * Uso:
 *   node infra/aws/desplegar.mjs v1.0.0              (región por defecto us-east-2)
 *   AWS_REGION=us-east-1 node infra/aws/desplegar.mjs v1.0.1
 *
 * Antes de la primera vez complete infra/aws/servicio-ecs-express.json
 * (ARN de los roles, del secreto y la URL pública) según docs/DESPLIEGUE_AWS.md.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const version = process.argv[2];
if (!version) {
  console.error("Indique la versión de la imagen, por ejemplo: node infra/aws/desplegar.mjs v1.0.0");
  process.exit(1);
}
const region = process.env.AWS_REGION || "us-east-2";
const repo = "mineblast-control";
const cluster = "mineblast";
const servicio = "mineblast-control";

const sh = (cmd, args, opciones = {}) => (execFileSync(cmd, args, { encoding: "utf8", stdio: ["pipe", "pipe", "inherit"], ...opciones }) ?? "").trim();
const aws = (...args) => sh("aws", [...args, "--region", region]);

const cuenta = aws("sts", "get-caller-identity", "--query", "Account", "--output", "text");
const registro = `${cuenta}.dkr.ecr.${region}.amazonaws.com`;
const imagen = `${registro}/${repo}:${version}`;

console.log("1/4 Repositorio ECR");
try {
  aws("ecr", "describe-repositories", "--repository-names", repo);
} catch {
  aws("ecr", "create-repository", "--repository-name", repo, "--image-scanning-configuration", "scanOnPush=true", "--image-tag-mutability", "IMMUTABLE");
}

console.log(`2/4 Construcción de ${imagen}`);
sh("docker", ["login", "--username", "AWS", "--password-stdin", registro], { input: aws("ecr", "get-login-password") });
sh("docker", ["build", "--platform", "linux/amd64", "-t", imagen, "."], { stdio: "inherit" });

console.log("3/4 Subida a ECR");
sh("docker", ["push", imagen], { stdio: "inherit" });

console.log("4/4 Servicio ECS Express Mode");
const plantilla = fs
  .readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "servicio-ecs-express.json"), "utf8")
  .replaceAll("CUENTA", cuenta)
  .replaceAll("REGION", region)
  .replaceAll("VERSION", version);
const config = JSON.parse(plantilla);
const arn = `arn:aws:ecs:${region}:${cuenta}:service/${cluster}/${servicio}`;
const existe = (() => {
  try {
    const r = JSON.parse(aws("ecs", "describe-services", "--cluster", cluster, "--services", servicio, "--output", "json"));
    return r.services?.some((s) => s.status === "ACTIVE");
  } catch {
    return false;
  }
})();

const archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mineblast-")), "servicio.json");
if (existe) {
  // Se envía el contenedor completo (variables y secretos incluidos) para no perder ninguno.
  fs.writeFileSync(archivo, JSON.stringify({ serviceArn: arn, primaryContainer: config.primaryContainer, healthCheckPath: config.healthCheckPath }, null, 2));
  aws("ecs", "update-express-gateway-service", "--cli-input-json", `file://${archivo}`);
  console.log(`Servicio actualizado a ${version}. ECS reemplaza las tareas de a una, sin cortar el servicio.`);
} else {
  try {
    aws("ecs", "create-cluster", "--cluster-name", cluster);
  } catch {
    /* ya existe */
  }
  fs.writeFileSync(archivo, JSON.stringify(config, null, 2));
  const r = JSON.parse(aws("ecs", "create-express-gateway-service", "--cli-input-json", `file://${archivo}`, "--output", "json"));
  console.log("Servicio creado. Dirección pública (puede tardar unos minutos en responder):");
  console.log(JSON.stringify(r.service?.activeConfigurations?.[0]?.ingressPaths ?? r, null, 2));
}
