FROM node:26-slim AS web-builder

WORKDIR /app
COPY package.json package-lock.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/ ./packages/
COPY apps/web/ ./apps/web/
RUN npm ci --no-audit --no-fund && npm run build:web

FROM node:26-slim AS runtime

WORKDIR /app

# Copy workspace manifests, backend, shared packages, built web SPA & static media
COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/ ./packages/
COPY apps/server/ ./apps/server/
COPY --from=web-builder /app/apps/web/dist ./apps/web/dist
COPY tools/ ./tools/
COPY 数据源/cards_full.json 数据源/diamond_cards.json ./数据源/
COPY 引擎/agent_kits.json ./引擎/
COPY 素材库/选手半身像 ./素材库/选手半身像
COPY 素材库/钻卡素材 ./素材库/钻卡素材
COPY 素材库/队伍logo ./素材库/队伍logo
COPY 素材库/英雄头像 ./素材库/英雄头像
COPY 素材库/地图风格 ./素材库/地图风格
COPY 素材库/地图官方 ./素材库/地图官方

# Link local workspaces offline (zero external runtime dependencies for Node 26 server)
RUN mkdir -p /app/node_modules/@val-manager /app/data \
  && ln -s ../../packages/shared /app/node_modules/@val-manager/shared \
  && ln -s ../../packages/engine /app/node_modules/@val-manager/engine \
  && ln -s ../../packages/game-core /app/node_modules/@val-manager/game-core \
  && ln -s ../../apps/server /app/node_modules/@val-manager/server \
  && chown -R node:node /app

USER node
ENV NODE_ENV=production
ENV PORT=3001
ENV HOST=0.0.0.0
ENV TRUST_PROXY=1
ENV DB_PATH=/app/data/val-manager.sqlite
ENV WORKER_COUNT=2

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/server/src/main.ts"]
