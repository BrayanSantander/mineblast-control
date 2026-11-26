# Protocolos y controles de seguridad de MineBlast Control

Resumen de los controles implementados, dónde están en el código, contra qué amenaza protegen y con qué prueba
se verifican. Referencias: OWASP ASVS 4.0 (nivel 2), OWASP Top 10 2021, NIST SP 800-63B (rev. 4) e ISO/IEC 27001:2022 (Anexo A).

## 1. Comunicaciones

| Control | Implementación | Referencia | Prueba |
|---|---|---|---|
| HTTPS obligatorio | El balanceador de ECS Express Mode solo escucha en 443 con certificado ACM. `proxy.ts` redirige http→https (308) si una solicitud llega sin `X-Forwarded-Proto: https`. | ASVS V9.1 · A02 | despliegue §9 |
| HSTS | `Strict-Transport-Security: max-age=31536000; includeSubDomains` en producción. | ASVS V14.4.5 | despliegue §9 |
| TLS hacia la base | `pg` con TLS y verificación del certificado de RDS (`MINEBLAST_DB_CA`, incluido en la imagen). RDS rechaza conexiones sin cifrar. | ASVS V9.2 · A.8.24 | — |
| TLS hacia Databricks | Driver oficial sobre HTTPS 443. | ASVS V9.2 | IT01 |
| Cookie segura | Prefijo `__Host-` en producción (solo HTTPS, `Path=/`, sin `Domain`), `HttpOnly`, `SameSite=Lax`, `Secure`, 8 h. | ASVS V3.4 | P15 |

## 2. Identidad y acceso

| Control | Implementación | Referencia | Prueba |
|---|---|---|---|
| Contraseñas | scrypt con sal por usuario y parámetros OWASP (N=2^15, r=8, p=3); los hash antiguos se fortalecen solos en el siguiente ingreso; nunca en texto plano ni en registros. | ASVS V2.4 · OWASP Password Storage | U03, U16, P26, P40 |
| Política de contraseñas | Mínimo 12 caracteres, máximo 128, frases permitidas, **sin reglas de composición**; se rechazan claves comunes, del contexto (empresa, mina, sistema), del usuario, repetidas o secuencias. | NIST 800-63B §3.1.1.2 · ASVS V2.1 | U04, P36 |
| Segundo factor (MFA) | TOTP (RFC 6238, 6 dígitos, 30 s) **obligatorio para Supervisor y Administrador** en producción; anti-repetición (un código sirve una vez); el código erróneo cuenta como intento fallido; secreto cifrado AES-256-GCM. | NIST 800-63B AAL2 · ASVS V2.8 | U11–U13, P34, P35 |
| Bloqueo por intentos | 5 intentos → 15 min, contador atómico en la base (válido aunque haya varias tareas). | ASVS V2.2.1 | P22 |
| Límite de solicitudes | 10/min por IP en login y solicitud de clave; 300/min en la API → 429. | ASVS V11.1.4 · A04 | U14, P37 |
| Sesión revocable | Token HMAC-SHA256 + tabla `sesiones`; cierre de sesión, cambio de rol, desactivación o restablecimiento de MFA la revocan. | ASVS V3.3 | P18, P23, P35 |
| Cierre por inactividad | 60 min sin uso (30 min para Supervisor y Administrador), configurable; la sesión se revoca y queda en la auditoría. | ASVS V3.3.2 | P41 |
| Autorización | `requerirPermiso()` en cada Route Handler: sesión, cuenta activa, clave cambiada, MFA activo si corresponde y permiso del rol. | ASVS V4.1 · A01 | P16, P17 |
| Separación de funciones | Quien solicita no despacha; quien despacha no aprueba ajustes; el administrador no opera inventario. | ISO 27001 A.5.3 | P21, U08 |
| Claves temporales | Aleatorias, 72 h, cambio obligatorio, sin revelar qué cuentas existen. | ASVS V2.5 | P26–P30 |

## 3. Aplicación web

| Control | Implementación | Referencia | Prueba |
|---|---|---|---|
| CSRF | Escrituras a la API solo con `Origin` del propio sitio (o sin `Origin` y `Sec-Fetch-Site` ≠ cross-site) + `SameSite=Lax`. | ASVS V4.2.2 · A01 | P37 |
| CSP y cabeceras | `Content-Security-Policy` (solo origen propio, `object-src 'none'`, `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`. | ASVS V14.4 · A05 | P37 |
| Inyección SQL | Todas las consultas parametrizadas (`?` → `$n`); los filtros dinámicos solo agregan marcadores. | ASVS V5.3.4 · A03 | U15 |
| Validación de entradas | Cuerpo máximo 256 KB (413); textos ≤ 500, listas ≤ 100, anidación ≤ 5, sin caracteres de control ni claves `__proto__`/`constructor` (`lib/validacion.ts`). | ASVS V5.1 · A03/A08 | U17, P42 |
| Inyección de fórmulas | La planilla de auditoría neutraliza celdas que empiezan con `= + - @`. | OWASP CSV Injection | — |
| Errores sin detalle | En producción las respuestas 500 no incluyen el mensaje técnico (`lib/errores.ts`); queda en CloudWatch. | ASVS V7.4.1 | — |
| Datos en caché | La API responde `Cache-Control: no-store`; el service worker nunca guarda respuestas de `/api/*`. | ASVS V8.2.1 | P39 |
| Concurrencia | Despacho y ajuste dentro de transacción con bloqueo de fila (`FOR UPDATE`) y re-verificación: no hay doble despacho. | A04 | P33 |

## 4. Datos y registros

| Control | Implementación | Referencia | Prueba |
|---|---|---|---|
| Auditoría inmutable | Disparadores que rechazan UPDATE/DELETE/TRUNCATE en `auditoria` + usuario de base sin esos permisos. | ISO 27001 A.8.15 · ASVS V7.3 | P24 |
| Auditoría sellada | Cada evento lleva `hash = SHA-256(hash_anterior ␟ campos)`, calculado por un disparador (SECURITY DEFINER en PostgreSQL). `GET /api/auditoria/verificar` y el botón «Verificar integridad» recalculan la cadena y señalan el evento alterado aunque se hayan desactivado los disparadores. La cabeza de la cadena se escribe en CloudWatch en cada verificación. | ISO 27002 8.15 · ASVS V7.3.3 | P43 |
| Mínimo privilegio en la base | `mineblast_app` solo DML; el esquema lo administra otro usuario (`infra/aws/permisos-app.sql`). | ISO 27001 A.8.2 | — |
| Cifrado en reposo | RDS con KMS; secretos TOTP con AES-256-GCM (clave derivada por HKDF). | ASVS V6.2 · A.8.24 | U13 |
| Secretos | AWS Secrets Manager → variables del contenedor; nada en el código, la imagen ni git (`.gitignore`, `.dockerignore`). En producción la app no arranca sin `MINEBLAST_SESSION_SECRET`. | ASVS V6.4 · A.8.9 | — |
| Credencial de Databricks | Entidad de servicio con OAuth M2M y permisos mínimos por esquema; sin tokens personales en la nube. | ASVS V2.10 | — |
| Respaldos | RDS automático 7 días + point-in-time; `npm run piloto:respaldo` en local. | ISO 27001 A.8.13 | — |
| Modo sin conexión | Los vales sin señal quedan en IndexedDB de la tablet asociados a quien los capturó; se envían solo con su sesión; aviso al cerrar sesión con pendientes. | A04 | P38, P39 |

## 5. Infraestructura

| Control | Implementación |
|---|---|
| Red | RDS sin acceso público; solo acepta 5432 desde el security group del servicio ECS. |
| Contenedor | Imagen mínima multi-etapa, sin compiladores ni código fuente, ejecuta como usuario `node` (no root). |
| Imagen | ECR con escaneo de vulnerabilidades al subir y etiquetas inmutables. |
| Integración continua | `.github/workflows/ci.yml`: TypeScript estricto, pruebas unitarias, compilación, `npm audit` (altas y críticas) y búsqueda de secretos con gitleaks en cada cambio. |
| Disponibilidad | Health check `/api/salud`; ECS reemplaza tareas no sanas; escalado 1–3 tareas; Multi-AZ opcional en RDS. |
| Cuenta AWS | Usuario IAM con MFA (no raíz); roles separados para ejecución (lee solo su secreto) e infraestructura. |

## 6. Controles agregados en la revisión ES3 (26-11-2026)

| Control | Implementación | Prueba |
|---|---|---|
| Sin clave inicial fija | Las cuentas iniciales usan `MINEBLAST_PASSWORD_INICIAL` o una clave aleatoria por cuenta mostrada una vez, siempre con cambio obligatorio; la clave publicada del prototipo obliga a cambiarla en bases antiguas | PA36 |
| Separación de funciones en el ajuste | Quien registró la conciliación no puede autorizar su ajuste (403 `SEPARACION_FUNCIONES`); un ajuste por conciliación (`AJUSTE_DUPLICADO`) y re-verificación del saldo | PA26, PA28 |
| Responsable tomado de la sesión | Despacho, devolución, conciliación y ajuste registran como responsable a la persona autenticada; un nombre escrito a mano solo queda como observación | PA33 |
| Estados del vale en el servidor | Anular (solo PENDIENTE, con motivo; el jefe solo los propios) y cerrar (solo DESPACHADO); un vale cerrado no admite devoluciones | PA31, PA32 |
| Sesión sin conexión | La tablet recuerda nombre, rol y vencimiento para reabrir la app sin señal; **no guarda token ni clave** y se borra al cerrar sesión o si el servidor la rechaza | E08 |
| Operaciones que requieren servidor | Sin señal, despacho/ingreso/conciliación/ajuste no se registran y la pantalla lo explica | E18 |
| Origen del dato | Panel y reporte declaran si los datos son operacionales, sintéticos o mixtos, su fuente y la hora de consulta | PA34, PA35 |

## 7. Normativa y estándares

Esta sección distingue cuatro cosas que no deben confundirse. **MineBlast Control no ha sido sometido a una
evaluación formal de cumplimiento legal ni a una auditoría o certificación ISO; nada de este documento debe leerse
como declaración de cumplimiento.**

**a) Obligaciones legales aplicables a la operación (no al software).** Son de la empresa minera y de sus
responsables; el sistema solo puede apoyar el registro:

| Norma (Chile) | Materia | Relación con el sistema |
|---|---|---|
| Ley 17.798 sobre Control de Armas y su texto refundido (Decreto 400/1978) | Control de explosivos, polvorines, consumidores autorizados | El sistema **no reemplaza** los libros, autorizaciones ni informes exigidos a la autoridad fiscalizadora; su registro es un apoyo interno |
| Reglamento complementario de la Ley 17.798 (DS 83/2007, Defensa) | Almacenamiento, transporte, manipulación y registro de explosivos | Los campos de vale, lote, polvorín y movimiento se diseñaron para facilitar la trazabilidad que el reglamento exige; la validación con el área legal está pendiente |
| Ley 19.628 sobre protección de la vida privada y Ley 21.719 (nueva ley de datos personales, con entrada en vigencia diferida) | Tratamiento de datos personales de trabajadores (nombre, correo, accesos) | Se minimizan los datos y se registran los accesos; falta la evaluación de la empresa (base de licitud, información a titulares, plazos de conservación) |
| Ley 21.459 sobre delitos informáticos | Accesos indebidos, alteración de datos | Respaldan el valor de la auditoría sellada como evidencia; no imponen requisitos técnicos al software |

**b) Estándares voluntarios usados como referencia de diseño** (las columnas «Referencia» de las secciones 1–4):
ISO/IEC 27001 y 27002 (controles de seguridad), ISO/IEC 25010 (calidad del software), OWASP ASVS 4 y OWASP Top 10
(seguridad de aplicaciones web), NIST SP 800-63B (contraseñas y segundo factor). Citar un control no significa
cumplir el estándar completo.

**c) Implementado y probado en este repositorio:** autenticación con bloqueo y 2.º factor, RBAC en cada Route
Handler, separación de funciones, auditoría inmutable y sellada, CSRF por origen, CSP y cabeceras, límite de
solicitudes, validación de entradas, transacciones con bloqueo, sesión sin conexión sin secretos (pruebas U, PA, E
y P indicadas en cada tabla).

**d) Pendiente o solo preparado:** cifrado en reposo con KMS, Secrets Manager, red privada de RDS, escaneo de
imagen en ECR y respaldos automáticos dependen del despliegue en AWS, que **no se ha realizado**; la entidad de
servicio de Databricks con OAuth M2M está documentada, no ejecutada; revisión legal del registro frente al DS 83/2007,
evaluación de datos personales y prueba de penetración externa están pendientes.

## Riesgos residuales y mejoras propuestas

- La CSP usa `'unsafe-inline'` en scripts porque las pantallas son estáticas; una CSP con *nonce* requiere render dinámico de todas las páginas.
- El límite de solicitudes es por tarea; para un límite global, AWS WAF con regla *rate-based*.
- Los vales en la cola de la tablet y la sesión sin conexión (sin token) no están cifrados en el navegador; la tablet debe tener bloqueo de pantalla y cuenta de usuario propia.
- MFA por TOTP no resiste *phishing* en tiempo real; una mejora futura es WebAuthn/passkeys.
- La cadena de sellos detecta alteraciones, pero un atacante con control total de la base podría truncar los últimos eventos y rehacer la cabeza; por eso la cabeza se copia a CloudWatch en cada verificación (conviene programar una verificación diaria).
- No existe registro público de cuentas: solo el administrador las crea, porque un sistema de control de explosivos no debe permitir el autoregistro.
