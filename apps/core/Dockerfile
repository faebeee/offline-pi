# Built with the repo root as context (compose.yml): `turbo prune` cuts the
# monorepo down to core and the workspaces it depends on (@outpost/ui,
# @outpost/web and its @outpost/api-client). The web app is built here
# and served by core at /.

# ---------------------------------------------------------------- prune ---
FROM node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS prune
ARG TURBO_VERSION=2.11.10
RUN npm install -g "turbo@${TURBO_VERSION}"
WORKDIR /repo
COPY . .
RUN turbo prune @outpost/core --docker
# every module manifest (apps/<name>/module.json): home tiles, nav, upstreams
RUN mkdir -p /manifests \
 && for f in apps/*/module.json; do \
      mkdir -p "/manifests/$(dirname "$f")" && cp "$f" "/manifests/$f"; \
    done

# ---------------------------------------------------------------- build ---
FROM node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS build
WORKDIR /app
COPY --from=prune /repo/out/json/ ./
RUN npm ci --ignore-scripts
COPY --from=prune /repo/out/full/ ./
# root files are not part of the pruned output
COPY tsconfig.base.json ./
# core and, before it (^build), the web app
RUN npx turbo run build --filter=@outpost/core

# ------------------------------------------------------------- vcgencmd ---
# Raspberry Pi firmware CLI (voltages, PMIC rails, throttle flags). It is not
# in Debian, so build it from raspberrypi/utils; it is a single C file that
# talks to /dev/vcio_gencmd, which compose.yml maps into the container.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS vcgencmd
# a fixed commit of raspberrypi/utils (master moves; bump it on purpose)
ARG RPI_UTILS_REF=cf42db188fda72ecf2bd46b9acd5c114b6cc6fb9
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates gcc libc6-dev git \
 && rm -rf /var/lib/apt/lists/*
RUN git init -q /src \
 && git -C /src fetch -q --depth 1 https://github.com/raspberrypi/utils "$RPI_UTILS_REF" \
 && git -C /src checkout -q FETCH_HEAD \
 && gcc -O2 -o /usr/local/bin/vcgencmd /src/vcgencmd/vcgencmd.c

# ---------------------------------------------------------------- tools ---
# The native tools of the modules core serves itself: pmtiles (Maps: region
# downloads), kiwix-serve and kiwix-manage (Library; static builds). Their
# versions and checksums are in tools.lock (read here, never sourced), the
# same list process mode downloads them from (lib/runtime.sh).
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS tools
ARG TARGETARCH
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
COPY tools.lock /tmp/tools.lock
RUN lock() { sed -n "s/^$1=//p" /tmp/tools.lock; } \
 && if [ "$TARGETARCH" = "arm64" ]; then a=ARM64 pm=arm64 kw=aarch64; else a=X64 pm=x86_64 kw=x86_64; fi \
 && pv="$(lock PMTILES_VERSION)" kv="$(lock KIWIX_TOOLS_VERSION)" \
 && curl -fsSL -o /tmp/pmtiles.tar.gz "https://github.com/protomaps/go-pmtiles/releases/download/v${pv}/go-pmtiles_${pv}_Linux_${pm}.tar.gz" \
 && echo "$(lock "PMTILES_SHA256_LINUX_$a")  /tmp/pmtiles.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/pmtiles.tar.gz -C /usr/local/bin pmtiles \
 && curl -fsSL -o /tmp/kiwix.tar.gz "https://download.kiwix.org/release/kiwix-tools/kiwix-tools_linux-${kw}-${kv}.tar.gz" \
 && echo "$(lock "KIWIX_SHA256_LINUX_$a")  /tmp/kiwix.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/kiwix.tar.gz -C /tmp \
 && install -m 755 "/tmp/kiwix-tools_linux-${kw}-${kv}/kiwix-serve" "/tmp/kiwix-tools_linux-${kw}-${kv}/kiwix-manage" /usr/local/bin/ \
 && rm -rf /tmp/pmtiles.tar.gz /tmp/kiwix* \
 && /usr/local/bin/pmtiles version \
 && /usr/local/bin/kiwix-serve --version | head -n 1

# -------------------------------------------------------------- runtime ---
FROM node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
WORKDIR /app
COPY --from=prune /repo/out/json/ ./
# the web app's packages are all devDependencies (bundled by Vite), so only
# core's runtime dependencies are installed here
RUN npm ci --omit=dev --ignore-scripts --workspace @outpost/core && npm cache clean --force
# the Outpost package, served at /ui/ (node_modules/@outpost/ui links here)
COPY --from=prune /repo/out/full/packages/ui packages/ui
COPY --from=prune /manifests/apps/ apps/
COPY --from=build /app/apps/core/dist apps/core/dist
# the built web app (node_modules/@outpost/web links to apps/web)
COPY --from=build /app/apps/web/dist apps/web/dist
# the documentation (docs/*.md), read by the Info screen (domain "info")
COPY --from=prune /repo/docs /app/docs
# what every setting means (domain "settings"); the checkout's copy wins
COPY --from=prune /repo/.env.example /app/.env.example
COPY --from=vcgencmd /usr/local/bin/vcgencmd /usr/local/bin/vcgencmd
COPY --from=tools /usr/local/bin/pmtiles /usr/local/bin/kiwix-serve /usr/local/bin/kiwix-manage /usr/local/bin/
# Network: iw (the hotspot's station list) and the IEEE vendor registry
RUN apt-get update \
 && apt-get install -y --no-install-recommends iw ieee-data \
 && rm -rf /var/lib/apt/lists/*

# Runs as the container's root, which under rootless Podman is the host user
# (unprivileged). That keeps the host user's `video` group (group_add:
# keep-groups) for the firmware device and lets it write DATA_DIR without uid mapping.
WORKDIR /app/apps/core
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 DATA_DIR=/app/data HOST_ROOT=/hostfs
EXPOSE 8080
# node:sqlite (reads podman's container DB) is still flagged experimental
CMD ["node", "--enable-source-maps", "--disable-warning=ExperimentalWarning", "dist/main.js"]
