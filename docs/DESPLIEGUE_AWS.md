# Despliegue de MineBlast Control en AWS

Guía paso a paso para dejar el sistema funcionando en la nube de Amazon Web Services.
Está pensada para hacerse desde la consola web de AWS; los comandos de la AWS CLI son opcionales.

> **Nota sobre AWS App Runner.** AWS dejó de aceptar clientes nuevos en App Runner a partir del 30 de abril de 2026
> y recomienda **Amazon ECS Express Mode** en su lugar. Esta guía usa ECS Express Mode. No tiene costo adicional:
> se paga solo por lo que crea (contenedores Fargate y balanceador).

---

## 1. Arquitectura en la nube

```
 Tablet / PC en faena                         AWS (región elegida, p. ej. sa-east-1 São Paulo)
 ┌─────────────────────┐   HTTPS 443   ┌───────────────────────────────────────────────────────────────┐
 │ Navegador (PWA)     │──────────────▶│ Application Load Balancer (certificado ACM, solo HTTPS)       │
 │ · service worker    │               │        │ HTTP interno :3000                                   │
 │ · cola IndexedDB    │               │        ▼                                                      │
 │   (vales sin señal) │               │ Amazon ECS Express Mode · Fargate (1–3 tareas)                │
 └─────────────────────┘               │   contenedor mineblast-control (Next.js 16, Node 22)          │
                                       │        │ TLS 5432              │ secretos al iniciar          │
                                       │        ▼                       ▼                              │
                                       │ Amazon RDS PostgreSQL     AWS Secrets Manager                 │
                                       │ (cifrado KMS, respaldos)  CloudWatch Logs (registros)         │
                                       └────────┬──────────────────────────────────────────────────────┘
                                                │ HTTPS 443 (OAuth M2M)
                                                ▼
                                       Databricks en AWS (SQL Warehouse, Unity Catalog «mineblast»)
                                       operacional → dw_v2 (estrella) → vistas de indicadores
```

| Pieza | Servicio AWS | Para qué |
|---|---|---|
| Aplicación | Amazon ECS Express Mode (Fargate) | Ejecuta el contenedor; escala de 1 a 3 tareas; reemplaza tareas sin corte al actualizar. |
| Entrada HTTPS | Application Load Balancer + AWS Certificate Manager | URL pública con certificado; solo escucha en 443. ECS Express Mode los crea solo. |
| Base operacional | Amazon RDS for PostgreSQL | Reemplaza al archivo SQLite. Cifrada en reposo (KMS), respaldos automáticos, TLS obligatorio. |
| Secretos | AWS Secrets Manager | Cadena de conexión, secreto de sesión, credenciales de Databricks. Nunca en el código ni en la imagen. |
| Imagen | Amazon ECR | Registro privado de la imagen Docker, con escaneo de vulnerabilidades al subir. |
| Registros | Amazon CloudWatch Logs | Salida del servidor (errores, avisos). La auditoría funcional queda en la tabla `auditoria`. |
| Analítica | Databricks (ya existente) | Data Warehouse e indicadores. La app se conecta con una entidad de servicio (OAuth M2M). |

### Región

Use **la misma región donde está su workspace de Databricks** si es una región de EE. UU. (evita tráfico entre regiones);
en caso contrario use **sa-east-1 (São Paulo)**, la de menor latencia desde Chile. La región del workspace se ve en la
consola de cuenta de Databricks (*Workspaces → mineblast → Region*). Todos los recursos de esta guía van en la misma región.

---

## 2. Requisitos

- Cuenta de AWS con un usuario IAM con permisos de administración (no use el usuario raíz) y **MFA activado**.
- En su equipo: Node.js 22, Docker Desktop y AWS CLI v2 (`aws configure` o `aws sso login`).
- Acceso de administrador al workspace de Databricks.

Antes de empezar, en la carpeta del proyecto:

```bash
npm install                 # actualiza package-lock.json con el driver «pg» de PostgreSQL
npm run prueba:unitarias    # 15 pruebas, deben pasar todas
```

---

## 3. Base de datos: Amazon RDS for PostgreSQL

Consola → **RDS → Create database**:

| Opción | Valor |
|---|---|
| Creation method | Standard create |
| Engine | PostgreSQL 16 (o la versión 16/17 más reciente) |
| Templates | Free tier (piloto) o Production |
| DB instance identifier | `mineblast-db` |
| Master username | `mineblast_admin` · contraseña administrada en **AWS Secrets Manager** (opción *Manage master credentials in AWS Secrets Manager*) |
| Instance class | `db.t4g.micro` (piloto) · `db.t4g.small` (operación) |
| Storage | gp3, 20 GB, *Enable storage autoscaling* hasta 100 GB |
| Multi-AZ | No en el piloto; **Sí** en producción si la disponibilidad lo justifica (duplica el costo de la instancia) |
| Connectivity | VPC por defecto · **Public access: No** · Security group nuevo `mineblast-db-sg` |
| Database authentication | Password authentication |
| Additional configuration → Initial database name | `mineblast` |
| Backup | Automated backups, retención **7 días** (o más) |
| Encryption | **Enable encryption** (clave `aws/rds` de KMS) |
| Deletion protection | **Activada** |

RDS para PostgreSQL 15 o superior ya rechaza conexiones sin cifrar (`rds.force_ssl = 1`). La aplicación además verifica
el certificado del servidor con el paquete de certificados raíz de RDS incluido en la imagen.

---

## 4. Databricks: entidad de servicio (OAuth máquina a máquina)

En la nube la aplicación no usa un token personal: usa una **entidad de servicio**, que no depende de ninguna persona.

1. Databricks → *Settings → Identity and access → Service principals → Add service principal* → nombre `mineblast-app`.
2. En la entidad: *Secrets → Generate secret*. Copie el **Client ID** y el **Secret** (el secreto se muestra una sola vez).
3. Permisos mínimos:
   - SQL Warehouse: *Permissions → mineblast-app → Can use*.
   - Unity Catalog: ejecute `databricks/05_permisos_unity_catalog.sql` como administrador. Resumen:
     ```sql
     GRANT USE CATALOG ON CATALOG mineblast TO `mineblast-app`;
     GRANT USE SCHEMA, SELECT, MODIFY ON SCHEMA mineblast.operacional TO `mineblast-app`; -- espejo (sincronización)
     GRANT USE SCHEMA, SELECT, MODIFY ON SCHEMA mineblast.dw TO `mineblast-app`;          -- pipeline v1 de los tableros
     GRANT USE SCHEMA, SELECT ON SCHEMA mineblast.analytics TO `mineblast-app`;           -- vistas de los tableros
     GRANT USE SCHEMA, SELECT ON SCHEMA mineblast.dw_v2 TO `mineblast-app`;               -- lo carga el job diario
     ```
     (Use el *Application ID* de la entidad si el nombre no es aceptado.)
   - Antes de la primera sincronización ejecute `databricks/03_operacional_v2.sql` (crea las tablas espejo que falten;
     no borra datos). Para el DW v2: `01_crear_dw_v2.sql` una vez y luego `04_carga_dw_v2.sql` (o el job de
     `job_carga_diaria.yml`). Ver `databricks/LEEME.md`.
4. Revoque el token personal usado en las pruebas (*Settings → Developer → Access tokens*).

---

## 5. Secretos: AWS Secrets Manager

Consola → **Secrets Manager → Store a new secret → Other type of secret**, nombre `mineblast/produccion`,
con estos pares clave/valor:

| Clave | Valor |
|---|---|
| `DATABASE_URL` | `postgres://mineblast_app:CLAVE@ENDPOINT-RDS:5432/mineblast?sslmode=require` (paso 7) |
| `MINEBLAST_SESSION_SECRET` | 48 bytes aleatorios: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `MINEBLAST_CLAVE_DATOS` | otro valor aleatorio generado igual (cifra los secretos del segundo factor) |
| `MINEBLAST_PASSWORD_INICIAL` | clave del administrador inicial, 12+ caracteres (se cambia al primer ingreso) |
| `DATABRICKS_CLIENT_ID` | Client ID de la entidad de servicio |
| `DATABRICKS_CLIENT_SECRET` | Secret de la entidad de servicio |
| `SMTP_PASSWORD` | (opcional) clave SMTP para enviar claves temporales |

Anote el **ARN** del secreto (termina en `-XXXXXX`). Cifrado con KMS; solo el rol de ejecución de la tarea podrá leerlo.

---

## 6. Roles IAM

1. **Rol de ejecución de la tarea** `mineblastTaskExecutionRole` (IAM → Roles → Create role → *Elastic Container Service Task*):
   - política administrada `AmazonECSTaskExecutionRolePolicy` (descargar la imagen y escribir registros);
   - política en línea con el contenido de `infra/aws/politica-leer-secretos.json` (reemplace REGION y CUENTA): permite **solo** leer `mineblast/produccion`.
2. **Rol de infraestructura** `ecsInfrastructureRoleForExpressServices` con la política administrada
   `AmazonECSInfrastructureRoleforExpressGatewayServices` (la consola de ECS Express Mode puede crearlo con *Create new role*).

---

## 7. Esquema, datos y usuario de mínimo privilegio

RDS no es accesible desde Internet. Para estos pasos, la forma más simple es habilitar acceso temporal:
RDS → `mineblast-db` → *Modify* → **Public access: Yes**, y en `mineblast-db-sg` agregar una regla de entrada
**PostgreSQL 5432 solo desde *My IP***. Al terminar el paso, vuelva a **No** y borre la regla.
(Alternativa sin abrir la base: AWS CloudShell en un entorno de VPC.)

```bash
# Cadena del usuario maestro (contraseña en Secrets Manager → rds!db-...)
export DATABASE_URL="postgres://mineblast_admin:CLAVE_MAESTRA@ENDPOINT-RDS:5432/mineblast?sslmode=require"

# a) Crear el esquema (mismo código que usa la aplicación)
npm run db:esquema

# b) Si ya hay datos del piloto en SQLite, migrarlos (todo o nada, verifica conteos).
#    Si la base es de la v11, el script la convierte al modelo v2 en una COPIA temporal
#    (el archivo original no se modifica) y luego la copia a RDS.
npm run db:migrar -- data/mineblast.db
```

Luego, con un cliente SQL (psql, DBeaver o pgAdmin) conectado como `mineblast_admin`, ejecute
`infra/aws/permisos-app.sql` cambiando la clave. Crea `mineblast_app`, que solo puede leer y escribir filas:
no puede crear ni alterar tablas, ni modificar o borrar la auditoría. Ponga esa cadena en `DATABASE_URL` del secreto.
La aplicación se configura con `MINEBLAST_OMITIR_DDL=1` (ya incluido en `infra/aws/servicio-ecs-express.json`).

**Vuelva a dejar la base sin acceso público.**

---

## 8. Imagen y servicio

### Opción A — script (recomendada)

Complete `infra/aws/servicio-ecs-express.json`: reemplace `XXXXXX` por el sufijo real del ARN del secreto y deje
`CUENTA`, `REGION` y `VERSION` tal cual (el script los completa). Luego:

```bash
AWS_REGION=sa-east-1 node infra/aws/desplegar.mjs v1.0.0
```

El script crea el repositorio ECR (escaneo de vulnerabilidades, etiquetas inmutables), construye y sube la imagen,
y crea el clúster `mineblast` y el servicio. Muestra la **URL pública** (`https://…on.aws`). Copie esa URL en
`MINEBLAST_URL_PUBLICA` del archivo JSON y vuelva a ejecutar el script con una versión nueva (`v1.0.1`).

### Opción B — consola

1. Suba la imagen a ECR (ECR → repositorio → *View push commands*).
2. ECS → **Express mode** → imagen desde ECR (por *digest*) → roles del paso 6.
3. *Additional configurations*: puerto del contenedor **3000**, health check path **`/api/salud`**,
   CPU 0.5 vCPU / 1 GB, escalado mínimo 1 y máximo 3, y las variables de entorno y secretos de
   `infra/aws/servicio-ecs-express.json` (tipo *Secret* con el ARN `…:secret:mineblast/produccion-XXXXXX:CLAVE::`).

### Conectar la aplicación con la base

RDS → `mineblast-db-sg` → regla de entrada **PostgreSQL 5432** con origen el **security group del servicio ECS**
(ECS → servicio → *Networking*). Nada más puede llegar a la base.

---

## 9. Verificación después del despliegue

| # | Prueba | Resultado esperado |
|---|---|---|
| 1 | `https://URL/api/salud` | `{"estado":"ok","base":"ok","motor":"postgres"}` |
| 2 | `curl -sI https://URL/login` | `strict-transport-security`, `content-security-policy`, `x-frame-options: DENY` |
| 3 | Ingresar con `admin` y la clave inicial | Pide cambiar la clave y luego activar la verificación en dos pasos |
| 4 | Crear cuentas reales y desactivar las de demostración | Solo cuentas nominativas activas |
| 5 | Registrar un vale y despacharlo | Saldo descontado; evento en Auditoría |
| 6 | En la tablet: instalar la app (*Agregar a pantalla de inicio*), modo avión, guardar un vale | «Guardado en esta tablet»; al quitar el modo avión se envía solo |
| 7 | Sincronización → enviar a la central | Estado **OK**; registros en `mineblast.operacional` (vales, vale_detalle con `nro_linea`, movimientos, conciliaciones, explosivos). El DW v2 se actualiza con el job diario (`04_carga_dw_v2.sql`) |
| 8 | CloudWatch → grupo `/ecs/mineblast-control` | Sin errores al iniciar |

---

## 10. Operación

- **Actualizar:** `node infra/aws/desplegar.mjs v1.0.x`. ECS levanta la tarea nueva, espera que `/api/salud` responda y retira la anterior.
- **Volver atrás:** desplegar la etiqueta anterior (las etiquetas son inmutables).
- **Respaldos:** RDS guarda respaldos diarios automáticos y permite restaurar a un instante (*point-in-time*) dentro de la retención.
  Antes de cambios grandes, tome una instantánea manual (*Actions → Take snapshot*).
- **Rotar secretos:** cambie el valor en Secrets Manager y fuerce un despliegue nuevo. Rotar `MINEBLAST_SESSION_SECRET` cierra todas las sesiones.
- **Alarmas sugeridas (CloudWatch):** CPU de RDS > 80 %, almacenamiento libre < 2 GB, tareas sanas < 1, respuestas 5xx del ALB.
- **Protección adicional opcional:** AWS WAF delante del ALB con el conjunto *Core rule set* y una regla *rate-based*.

## 11. Costo mensual aproximado

Valores de lista de referencia; en São Paulo los precios son más altos que en N. Virginia
(por ejemplo, RDS `db.t4g.micro` ≈ US$ 25/mes en sa-east-1 frente a ≈ US$ 12/mes en us-east-1).
Confirme con la [calculadora de precios de AWS](https://calculator.aws/).

| Recurso | Configuración | US$/mes (aprox.) |
|---|---|---|
| ECS Fargate | 1 tarea 0,5 vCPU / 1 GB, 24×7 | 18 – 28 |
| Application Load Balancer | 1 ALB, tráfico bajo | 18 – 25 |
| RDS PostgreSQL | db.t4g.micro, 20 GB gp3, Single-AZ | 15 – 30 |
| Secrets Manager | 1 secreto | 0,40 |
| CloudWatch Logs + ECR | pocos GB | 1 – 3 |
| **Total AWS** | | **≈ 55 – 85** |

Databricks se cobra aparte (SQL Warehouse por DBU mientras está encendido; configure el apagado automático).

## 12. Problemas frecuentes

| Síntoma | Causa probable |
|---|---|
| La tarea se reinicia y el log dice «MINEBLAST_SESSION_SECRET no está definido» | Falta el secreto o el rol de ejecución no puede leerlo (paso 5 y 6). |
| `/api/salud` responde 503 | La tarea no llega a RDS: revise la regla de `mineblast-db-sg` (paso 8) y `DATABASE_URL`. |
| «permission denied for table …» al iniciar | Falta `MINEBLAST_OMITIR_DDL=1` con el usuario de mínimo privilegio, o no se ejecutó `permisos-app.sql`. |
| «Origen de la solicitud no permitido» | Se usa un dominio propio: agréguelo en `MINEBLAST_ORIGENES_PERMITIDOS`. |
| El panel dice «El Data Warehouse no está disponible» | Revise Client ID/Secret y los permisos de la entidad de servicio (paso 4); el SQL Warehouse debe estar encendido. |
| `/api/salud` responde 503 y el log dice `SELF_SIGNED_CERT_IN_CHAIN` | La app no pudo leer el certificado raíz de RDS. Corregido en el Dockerfile (carpeta `/app/certs` con permiso 755). Al arrancar, el log debe decir `[db] PostgreSQL con TLS verificado con /app/certs/rds-global-bundle.pem`. |
| `Connection terminated due to connection timeout` | Falta la regla de entrada 5432 en `mineblast-db-sg` desde el grupo de seguridad del servicio (`mineblast-mineblast-control-vpc-…`). |
| «Unable to assume the service linked role» al crear el servicio | Cuenta nueva sin `AWSServiceRoleForECS`: `aws iam create-service-linked-role --aws-service-name ecs.amazonaws.com` (o reintentar: lo crea `create-cluster`). |
| «exceeded the limit on the number of vCPUs» | Cuenta nueva con cuota baja de Fargate. Se usa 1 tarea (`maxTaskCount: 1`). Si un despliegue queda trabado: `aws ecs update-service --desired-count 0`, esperar y luego `--task-definition <última> --desired-count 1 --deployment-configuration "minimumHealthyPercent=0,maximumPercent=200" --force-new-deployment`. |
| `aws login` no sirve porque la cuenta entra con Google | Crear un usuario IAM solo para la CLI con clave de acceso y `aws configure`; desactivar la clave al terminar. |

## 13. Registro del despliegue real (30-11-2026)

- Región `us-east-2` (Ohio); RDS PostgreSQL `mineblast-db`; secreto `mineblast/produccion`; ECR `mineblast-control`; servicio ECS Express `mineblast/mineblast-control` (0,5 vCPU, 1 GB).
- Versiones: v1.0.0–v1.0.2 no conectaron (rol vinculado ausente; certificado ilegible). **v1.0.3** (definición `:4`) en ejecución.
- Verificación: log `[db] PostgreSQL con TLS verificado con /app/certs/rds-global-bundle.pem`; `GET /api/salud` → `{"estado":"ok","base":"ok","motor":"postgres","ms":1}`.
| Panel: «access_denied (Scopes 'all-apis' are not assigned to the client …)» | El secreto OAuth de la entidad tiene alcance restringido (`sql`). Desde v1.0.4 la aplicación pide el token con alcance `sql` (variable opcional `DATABRICKS_OAUTH_SCOPE`); antes lo pedía el conector con `all-apis` (defecto D39). |
