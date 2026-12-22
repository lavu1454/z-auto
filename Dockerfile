# Multi-stage production image keeping runtime node_modules lean (~175 MB) without devDependencies or .cache/
FROM node:22.19.0-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts/prune-node-modules.mjs ./scripts/
RUN npm ci --include=dev
COPY . .
RUN npm run build

FROM node:22.19.0-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/var/data
ENV CACHE_DIR=/var/data/cache

COPY package.json package-lock.json ./
COPY scripts/prune-node-modules.mjs ./scripts/
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY server.ts ./server.ts
COPY src ./src
COPY seed ./seed
COPY drizzle ./drizzle

RUN mkdir -p /var/data /var/data/cache

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
