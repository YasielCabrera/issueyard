# The hosted images of docs/specs/15-deployment-and-operations.md, "The hosted
# images". Build both from the repository root:
#
#   docker build -f deploy/Dockerfile --target switchboard -t ticket-landia-switchboard .
#   docker build -f deploy/Dockerfile --target connect -t ticket-landia-connect .
#
# Both run the commit they were built from; neither installs ticket-landia from
# a registry.
ARG NODE_IMAGE=node:26-slim

FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION=12.8.1
# Native modules without a prebuild for the build's platform (utf-8-validate on
# linux-arm64) compile through node-gyp. Only this stage has the toolchain.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
# `ph build` runs tsc through pnpm, so pnpm stays on this stage's PATH (Q19).
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /app
# The lockfile alone fills the store, so a source change doesn't redo the
# download; the cache mount keeps the store between builds.
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=ticket-landia-pnpm,target=/root/.local/share/pnpm/store \
    pnpm fetch
COPY . .
RUN --mount=type=cache,id=ticket-landia-pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --offline --frozen-lockfile
# A Connect build empties dist/, so it runs first.
RUN NODE_ENV=production pnpm exec ph-cli run connect build \
 && NODE_ENV=production pnpm exec ph-cli build

# The Switchboard. The project keeps ph-cli and Powerhouse in devDependencies,
# so node_modules can't be pruned without removing the runtime; the final
# stage still leaves out the sources, the tests and the docs.
FROM ${NODE_IMAGE} AS switchboard
ENV NODE_ENV=production PH_USER_DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/hosts ./hosts
COPY --from=build /app/package.json /app/powerhouse.config.json /app/powerhouse.manifest.json ./
COPY --chmod=755 deploy/switchboard-entrypoint.sh /usr/local/bin/switchboard-entrypoint
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 7879
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:7879/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["switchboard-entrypoint"]

# The Connect site and a web server that sends the headers of 14 §8.
FROM ${NODE_IMAGE} AS connect
ENV NODE_ENV=production PORT=8080 SITE_DIR=/site
WORKDIR /srv
COPY --from=build /app/.ph/connect-build/dist /site
COPY deploy/connect/server.ts deploy/connect/config.ts ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/powerhouse.config.json').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "server.ts"]
