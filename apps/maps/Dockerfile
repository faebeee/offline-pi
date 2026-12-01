# Built with the repo root as context (compose.yml): `turbo prune` cuts the
# monorepo down to the maps backend and the packages it depends on
# (@outpost/maps-shared). Its UI is the web app (apps/web), served by core.

# ---------------------------------------------------------------- prune ---
FROM node:25-slim@sha256:81db02c4b671288a03915da9534dbd54f96d0e7c24d80ccc54f5b36b2e684370 AS prune
ARG TURBO_VERSION=2.11.10
RUN npm install -g "turbo@${TURBO_VERSION}"
WORKDIR /repo
COPY . .
RUN turbo prune @outpost/maps-backend --docker

# ---------------------------------------------------------------- build ---
FROM node:25-slim@sha256:81db02c4b671288a03915da9534dbd54f96d0e7c24d80ccc54f5b36b2e684370 AS build
WORKDIR /app
COPY --from=prune /repo/out/json/ ./
# better-sqlite3 ships a binding.gyp, and npm's default for that is `node-gyp
# rebuild` even though the package has no install script. This image has no
# compiler, and it does not need one: the package bundles N-API prebuilds, and
# this stage only runs tsc. It is the only package here with scripts.
RUN npm ci --ignore-scripts
COPY --from=prune /repo/out/full/ ./
# root files are not part of the pruned output
COPY tsconfig.base.json ./
# builds @outpost/maps-shared, then the backend
RUN npx turbo run build --filter=@outpost/maps-backend

# -------------------------------------------------------------- pmtiles ---
# Linux go-pmtiles CLI, same version as UPSTREAM.pmtilesVersion
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS pmtiles
ARG PMTILES_VERSION=1.31.2
ARG TARGETARCH
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
# the release archives' SHA-256 (bump with PMTILES_VERSION: gh release view)
ARG PMTILES_SHA256_ARM64=f8bd47e7ea866863489cad588fbaf2f31f42e5821f7a03f009b3769f05801cb1
ARG PMTILES_SHA256_X86_64=3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f
RUN if [ "$TARGETARCH" = "arm64" ]; then arch=arm64 sum="$PMTILES_SHA256_ARM64"; else arch=x86_64 sum="$PMTILES_SHA256_X86_64"; fi \
 && curl -fsSL -o /tmp/pmtiles.tar.gz "https://github.com/protomaps/go-pmtiles/releases/download/v${PMTILES_VERSION}/go-pmtiles_${PMTILES_VERSION}_Linux_${arch}.tar.gz" \
 && echo "$sum  /tmp/pmtiles.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/pmtiles.tar.gz -C /usr/local/bin pmtiles \
 && rm /tmp/pmtiles.tar.gz \
 && /usr/local/bin/pmtiles version

# -------------------------------------------------------------- runtime ---
FROM node:25-slim@sha256:81db02c4b671288a03915da9534dbd54f96d0e7c24d80ccc54f5b36b2e684370
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates unzip \
 && rm -rf /var/lib/apt/lists/*

COPY --from=prune /repo/out/json/ ./
RUN npm ci --omit=dev --ignore-scripts --workspace @outpost/maps-backend \
 && npm cache clean --force

COPY --from=build /app/packages/maps-shared/dist packages/maps-shared/dist
COPY --from=build /app/apps/maps/backend/dist apps/maps/backend/dist
COPY --from=pmtiles /usr/local/bin/pmtiles apps/maps/bin/pmtiles

# The module root (PATHS.root): data/ and assets/ are bind mounts (compose.yml)
WORKDIR /app/apps/maps
RUN mkdir -p data/regions assets .tmp && chown -R node:node data assets .tmp bin
USER node

ENV NODE_ENV=production HOST=0.0.0.0 PORT=8081
EXPOSE 8081
CMD ["node", "--enable-source-maps", "backend/dist/main.js"]
