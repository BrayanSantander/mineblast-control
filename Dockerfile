# MineBlast Control — imagen para Amazon ECS (Fargate) con ECS Express Mode.
# Construcción:  docker build -t mineblast-control .
# Prueba local:  docker run -p 3001:3000 --env-file .env.produccion -v mineblast-datos:/app/data mineblast-control

# ---------- 1. dependencias (incluye compilador para better-sqlite3)
FROM node:22-bookworm-slim AS dependencias
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# Si package-lock.json no incluye aún «pg», ejecute «npm install» una vez en su equipo y vuelva a construir.
RUN npm ci --no-audit --no-fund

# ---------- 2. compilación de Next.js (salida «standalone»)
FROM node:22-bookworm-slim AS compilacion
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=dependencias /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---------- 3. imagen final mínima, sin compiladores ni código fuente
FROM node:22-bookworm-slim AS ejecucion
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    MINEBLAST_DB_CA=/app/certs/rds-global-bundle.pem \
    NODE_EXTRA_CA_CERTS=/app/certs/rds-global-bundle.pem

# Certificados raíz de Amazon RDS: la conexión a PostgreSQL verifica el servidor (TLS).
# ADD --chmod también deja la carpeta en 644 (sin permiso de paso): se corrige más abajo a 755.
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/certs/rds-global-bundle.pem

COPY --from=compilacion --chown=node:node /app/public ./public
COPY --from=compilacion --chown=node:node /app/.next/standalone ./
COPY --from=compilacion --chown=node:node /app/.next/static ./.next/static

# Carpeta de la base SQLite (solo puesto local o piloto; en AWS se usa RDS). Debe pertenecer a «node»
# para que la aplicación pueda escribirla sin privilegios; un volumen montado aquí hereda ese dueño.
RUN mkdir -p /app/data && chown node:node /app/data \
    && chmod 755 /app/certs && chmod 644 /app/certs/rds-global-bundle.pem
ENV MINEBLAST_DATA_DIR=/app/data

# Sin privilegios de administrador dentro del contenedor.
USER node
EXPOSE 3000
CMD ["node", "server.js"]
