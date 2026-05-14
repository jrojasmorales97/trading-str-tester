# ---------------------------------------------------------------------------
# Builder
# ---------------------------------------------------------------------------
FROM node:22-alpine AS builder

WORKDIR /app

# Native modules such as better-sqlite3 need a toolchain during install
RUN apk add --no-cache python3 make g++

# Copy workspace root package files (needed for cross-package imports)
COPY package.json package-lock.json tsconfig.json ./
COPY src/ ./src/

# Copy paper-trader package
COPY paper-trader/package.json paper-trader/package-lock.json ./paper-trader/
COPY paper-trader/tsconfig.json ./paper-trader/
COPY paper-trader/src/ ./paper-trader/src/

# Install all deps (root + paper-trader)
RUN npm ci --prefix .
RUN npm ci --prefix paper-trader

# Build paper-trader (tsc)
RUN npm run build --prefix paper-trader

# ---------------------------------------------------------------------------
# Runtime
# ---------------------------------------------------------------------------
FROM node:22-alpine AS runtime

# Install timezone data so TZ env var works correctly
RUN apk add --no-cache tzdata

WORKDIR /app

# Copy built output
COPY --from=builder /app/paper-trader/dist ./paper-trader/dist/

# Copy non-TypeScript runtime assets that tsc does not emit
COPY --from=builder /app/paper-trader/src/infrastructure/db/schema.sql ./paper-trader/dist/paper-trader/src/infrastructure/db/schema.sql

# Copy production node_modules
COPY --from=builder /app/node_modules ./node_modules/
COPY --from=builder /app/paper-trader/node_modules ./paper-trader/node_modules/

# Persistent volumes
VOLUME ["/data", "/backups", "/logs"]

# Health check endpoint
EXPOSE 3001
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- http://localhost:3001/health | grep -q '"status"' || exit 1

# Default env overrides (can all be overridden via docker-compose / .env)
ENV NODE_ENV=production \
    TZ=UTC \
    DB_PATH=/data/paper-trading.db \
    BACKUP_DIR=/backups \
    LOG_DIR=/logs

CMD ["node", "paper-trader/dist/paper-trader/src/index.js"]
