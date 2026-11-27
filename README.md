# MineBlast Control

MineBlast Control es el sistema de control administrativo y trazabilidad de explosivos de Holesteck Ltda. en Mina Tránsito. Se compone de dos partes:

- **Aplicación operacional (Next.js 16 + TypeScript).** Registra vales, inventario por lote, despachos, devoluciones, conciliaciones y ajustes. En la nube usa **PostgreSQL (Amazon RDS)**; en un equipo local usa **SQLite**. El mismo código funciona con ambos (`lib/db.ts`). Se instala en la tablet como aplicación (PWA) y **guarda los vales aunque no haya señal**, enviándolos al reconectar.
- **Analítica (Databricks).** La sincronización replica los registros en `mineblast.operacional`, y el pipeline carga el Data Warehouse `mineblast.dw`. El panel ejecutivo y el reporte mensual consultan las vistas de `mineblast.analytics`.

## Despliegue en la nube (AWS)

> **Estado:** preparado, **no desplegado**. El repositorio contiene el `Dockerfile`, los scripts y la guía; no hay
> infraestructura AWS creada ni se han ejecutado las pruebas IT/IO contra ella.

Ver **[docs/DESPLIEGUE_AWS.md](docs/DESPLIEGUE_AWS.md)**: Amazon ECS Express Mode (Fargate) + Amazon RDS for PostgreSQL +
AWS Secrets Manager, con `Dockerfile`, script de despliegue (`infra/aws/desplegar.mjs`) y migración de los datos del
piloto (`npm run db:migrar`). Los controles de seguridad están en **[docs/SEGURIDAD.md](docs/SEGURIDAD.md)**.

## Puesta en marcha (equipo local)

```bash
npm install
cp .env.example .env.local     # definir MINEBLAST_SESSION_SECRET
npm run dev                    # http://localhost:3000 (desarrollo; el modo sin conexión requiere npm run build + npm run start)
```

La primera vez que arranca, la aplicación crea las tablas (en `data/mineblast.db`, o en PostgreSQL si existe `DATABASE_URL`) y, en desarrollo, estas cuentas iniciales (en producción solo se crea `admin`):

| Usuario | Rol | Pantalla de inicio |
|---|---|---|
| `jefeturno` | Jefe de turno | Nuevo vale |
| `polvorin` | Encargado de polvorín | Vales |
| `supervisor` | Supervisor de operaciones | Panel ejecutivo |
| `admin` | Administrador del sistema | Usuarios y roles |

**No existe una contraseña fija.** Si `MINEBLAST_PASSWORD_INICIAL` está definida (12 caracteres o más; obligatoria en
producción) se usa esa; si no, el sistema genera una clave aleatoria distinta para cada cuenta y la muestra **una sola
vez** en la consola del servidor. En ambos casos cada persona debe fijar su propia contraseña en el primer ingreso.
Una base creada con una versión anterior que aún tenga la clave del prototipo publicada en la documentación v11 obliga
a cambiarla en el siguiente ingreso (queda en la auditoría como `CAMBIO_OBLIGADO`). Las cuentas nuevas se crean desde
**Usuarios y roles** (ver «Cuentas y claves temporales»). La lista de usuarios de prueba en la pantalla de acceso
(`NEXT_PUBLIC_MINEBLAST_CUENTAS_DEMO=1`) nunca aparece en producción y conviene dejarla apagada en la presentación.

## Cuentas y claves temporales

1. El administrador crea la cuenta en **Usuarios y roles → Nueva cuenta** (nombre, usuario, correo, cargo y rol).
   No escribe ninguna contraseña: el sistema genera una **clave temporal** aleatoria (formato `XXXX-XXXX-XXXX`)
   que vence en 72 horas (`MINEBLAST_HORAS_CLAVE_TEMPORAL`).
2. La clave se envía por correo al usuario si el envío está configurado. Además se muestra una sola vez al
   administrador, con los botones «Copiar mensaje» y «Abrir en mi correo» para entregarla por otro medio.
3. Al ingresar con la clave temporal, el usuario debe crear su propia contraseña antes de usar el sistema.
   Una clave temporal vencida no permite ingresar.
4. Si alguien olvida su contraseña, usa **«¿Olvidaste tu contraseña?»** en el acceso. La solicitud aparece en
   **Usuarios y roles** (y llega por correo a los administradores con correo registrado). El administrador
   pulsa **Enviar clave temporal**: se genera una nueva, se cierran las sesiones abiertas y la anterior deja de servir.

### Envío por correo (opcional)

Configurar en `.env.local` una cuenta SMTP. Con Gmail o Google Workspace se usa una
[contraseña de aplicación](https://myaccount.google.com/apppasswords) (requiere verificación en dos pasos):

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=cuenta@gmail.com
SMTP_PASSWORD=xxxx xxxx xxxx xxxx
SMTP_FROM=MineBlast Control <cuenta@gmail.com>
MINEBLAST_URL_PUBLICA=http://localhost:3000
```

Con Microsoft 365: `SMTP_HOST=smtp.office365.com` y `SMTP_PORT=587` (STARTTLS). Sin estas variables
el sistema funciona igual; solo no envía correos y el administrador entrega la clave a mano.

## Conexión con Databricks

El panel ejecutivo y los reportes leen el Data Warehouse en Databricks. Si aparece
«El Data Warehouse no está disponible» (o el error `databricks auth token -p mineblast`),
falta la credencial. Hay dos formas de entregarla:

1. **Token personal** (más simple): en Databricks, *Settings → Developer → Access tokens*,
   generar un token y agregarlo en `.env.local` como `DATABRICKS_TOKEN=dapi...`.
2. **CLI de Databricks**: instalarla y autenticar el perfil una vez:
   `databricks auth login --host https://dbc-ea1ad31e-4ac2.cloud.databricks.com --profile mineblast`.
   La sesión de la CLI vence periódicamente; si vuelve a aparecer el aviso, repetir el comando.

Después de cambiar `.env.local`, reiniciar `npm run dev`. El SQL Warehouse debe estar encendido.
Mientras el Data Warehouse no responde, los módulos de operación (vales, inventario,
conciliación) siguen funcionando y sus registros quedan pendientes de sincronización.

## Seguridad implementada

Resumen (detalle y referencias OWASP/NIST/ISO 27001 en [docs/SEGURIDAD.md](docs/SEGURIDAD.md)):

| Control | Implementación |
|---|---|
| Transporte | HTTPS obligatorio con HSTS en producción; TLS verificado hacia PostgreSQL (RDS) y Databricks. |
| Contraseñas | scrypt con sal. Política NIST SP 800-63B: mínimo 12 caracteres, frases permitidas, sin reglas de composición, lista de claves prohibidas. |
| Segundo factor | TOTP (Microsoft/Google Authenticator) obligatorio en producción para Supervisor y Administrador; secreto cifrado AES-256-GCM. |
| Sesión | Cookie `HttpOnly`, `SameSite=Lax`, `Secure`, firma HMAC-SHA256, 8 horas, revocable en el servidor. |
| Bloqueo y límites | Sesión cerrada tras 60 min sin uso (30 min para perfiles privilegiados); 5 intentos fallidos → 15 min; 10 intentos de ingreso por minuto e IP; 300 solicitudes de API por minuto e IP. |
| CSRF y cabeceras | Verificación de `Origin` en escrituras; CSP, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`. |
| Autorización | `requerirPermiso()` en cada Route Handler; separación de funciones entre roles. |
| Auditoría | Solo adición, protegida por disparadores y por permisos del usuario de base de datos; cada evento sellado con SHA-256 encadenado (botón «Verificar integridad»). |
| Entradas | Cuerpo máximo 256 KB y validación de textos, listas y claves peligrosas en cada escritura. |
| Secretos | AWS Secrets Manager; la aplicación no arranca en producción sin secreto de sesión ni base PostgreSQL. |

## Pruebas

```bash
npm run prueba:unitarias        # 17 pruebas: seguridad (TOTP RFC 6238, cifrado, hash, política, entradas), límites, traducción SQL
npm run prueba:api              # 36 pruebas (PA01–PA36) de la API v2 sobre una SQLite temporal; PostgreSQL con
                                #   DATABASE_URL=... MINEBLAST_PRUEBAS_BD_DESECHABLE=1
npm run prueba:e2e -- --clave … # 18 pruebas (E01–E18) en Chrome con la app corriendo (requiere puppeteer:
                                #   npm install --no-save puppeteer); incluye desconexión real del navegador
npm run prueba:dw               # IT01–IT12 contra Databricks (dw y dw_v2) — requiere credenciales reales
npm run prueba:io               # IO01–IO10 interoperabilidad AWS ↔ Databricks (ver docs/GUIA_PUESTA_EN_MARCHA.md)
python3 scripts/pruebas-dw-v2/probar_carga_postgres.py envios.json --psql "psql ..."   # carga del DW v2 sobre PostgreSQL
```

Resultados con fecha, entorno y evidencia: **[REPORTE_PRUEBAS_ES3.md](REPORTE_PRUEBAS_ES3.md)**. Las pruebas contra
Databricks real y AWS no se han ejecutado en esta revisión (bloqueadas por falta de credenciales y despliegue).

### Datos de demostración (ES3)

```bash
npm run demo:datos                          # crea ./data-demo y muestra UNA VEZ la clave aleatoria de las cuentas
npm run build && MINEBLAST_DATA_DIR=data-demo MINEBLAST_PERMITIR_SQLITE=1 MINEBLAST_FORZAR_HTTPS=0 MINEBLAST_COOKIE_INSEGURA=1 npm run start
#   versión compilada (necesaria para el modo sin conexión), en un puesto local por http con SQLite
```

Los datos de demostración y el dataset 2022–2026 son **sintéticos** (`fuente_origen = SINTETICO_DEMO`) y el panel y el
reporte lo indican. El script se niega a correr en producción, sobre PostgreSQL sin `MINEBLAST_DEMO_CONFIRMAR=1` o
sobre una base con datos sin `MINEBLAST_DEMO_FORZAR=1`. Guion de 8 minutos: **[DEMO_ES3_MINEBLAST.md](DEMO_ES3_MINEBLAST.md)**.

### Documentación

[Arquitectura real](docs/ARQUITECTURA.md) · [Seguridad y normativa](docs/SEGURIDAD.md) ·
[Auditoría técnica ES3](AUDITORIA_TECNICA_ES3.md) · [Cumplimiento de la rúbrica](CUMPLIMIENTO_RUBRICA_ES3.md) ·
[Databricks](databricks/LEEME.md) · [Despliegue AWS (preparado, no desplegado)](docs/DESPLIEGUE_AWS.md) ·
variables de entorno en `.env.example`.

Modelo de datos v2 (22 tablas): catálogos (explosivo, lote, labor, turno…), `vale_detalle` con clave
`(vale_id, nro_linea)` y cada movimiento ligado a su documento de origen (línea de vale o conciliación). Una base
v11 se convierte sola al iniciar. Puesta en marcha paso a paso: **[docs/GUIA_PUESTA_EN_MARCHA.md](docs/GUIA_PUESTA_EN_MARCHA.md)**.

El paquete `mineblast-evidencias` incluye el arnés que ejecuta **42 pruebas** sobre los Route Handlers reales, en
**SQLite y en PostgreSQL** (`DATABASE_URL=...`), más una prueba del modo sin conexión en Chromium real (P39). Cubre
registro, inventario, despacho (incluido el despacho simultáneo del mismo vale), conciliación, persistencia,
sincronización, permisos, bloqueo, revocación, auditoría inmutable, claves temporales, segundo factor, política de
contraseñas, CSRF, cabeceras, límite de solicitudes, reenvío idempotente desde la tablet, fortalecimiento del hash, cierre por inactividad, entradas abusivas y detección de manipulación de la auditoría sellada.

## Estructura relevante

```
proxy.ts                    HTTPS/HSTS, CSP, CSRF, límite de solicitudes y control de acceso previo
lib/db.ts                   capa de datos: PostgreSQL (nube) o SQLite (local), transacciones
lib/esquema.ts              tablas, índices y disparadores en ambos dialectos
lib/seguridad.ts            contraseñas, firma de sesión, TOTP y cifrado
lib/limite.ts               límite de solicitudes por IP
lib/cola-offline.ts         cola de vales sin conexión (IndexedDB) y reenvío
public/sw.js                service worker (abrir la app sin señal)
app/api/salud               chequeo de salud para el balanceador
app/cuenta/seguridad        activación de la verificación en dos pasos
lib/cuentas.ts              cuentas, sesiones, bloqueo y auditoría de acceso
lib/autorizacion.ts         requerirSesion / requerirPermiso para la API
lib/usuarios.ts             roles y permisos
app/login                   pantalla de acceso
app/cuenta/contrasena       cambio de contraseña
app/administracion/usuarios administración de cuentas
app/auditoria               bitácora de auditoría
Dockerfile                  imagen para Amazon ECS (Fargate)
infra/aws/                  plantilla del servicio, permisos, script de despliegue
scripts/migrar-sqlite-a-postgres.mjs  migración de los datos del piloto a RDS
docs/                       guía de despliegue y controles de seguridad
```
