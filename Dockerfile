# syntax=docker/dockerfile:1.7

# ---- Stage 1: Build TypeScript backend ----
FROM node:20-alpine AS backend-builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- Stage 2: Production-only backend dependencies ----
FROM node:20-alpine AS prod-deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- Stage 3: Build React SPA frontend ----
FROM node:20-alpine AS frontend-builder
WORKDIR /frontend
COPY frontend/package*.json ./
RUN npm install
COPY frontend/ ./
RUN npm run build

# ---- Target A: Hardened non-root API & Worker image ----
FROM node:20-alpine AS api
ARG APP_VERSION=1.0.0
ENV NODE_ENV=production \
    PORT=5000 \
    APP_VERSION=${APP_VERSION}

LABEL org.opencontainers.image.title="ticketflow-api" \
      org.opencontainers.image.description="TicketFlow REST API & BullMQ Worker" \
      org.opencontainers.image.version="${APP_VERSION}"

WORKDIR /app
RUN apk upgrade --no-cache \
  && apk add --no-cache dumb-init curl \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn*

COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=backend-builder --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
RUN mkdir -p /data/uploads && chown -R node:node /data/uploads

USER node
EXPOSE 5000

HEALTHCHECK --interval=20s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:5000/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/server.js"]

# ---- Target B: Nginx Reverse Proxy + Load Balancer + Static React SPA ----
FROM nginx:1.27-alpine AS web
ARG APP_VERSION=1.0.0
LABEL org.opencontainers.image.title="ticketflow-web" \
      org.opencontainers.image.description="TicketFlow Nginx LB & React SPA" \
      org.opencontainers.image.version="${APP_VERSION}"

RUN apk upgrade --no-cache

COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend-builder /frontend/dist /usr/share/nginx/html

EXPOSE 80
HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1/nginx-health >/dev/null 2>&1 || exit 1
