# The hosted images of docs/specs/15-deployment-and-operations.md, "The hosted
# images". Build both from the repository root:
#
#   docker build -f deploy/Dockerfile --target switchboard -t issueyard-switchboard .
#   docker build -f deploy/Dockerfile --target connect -t issueyard-connect .
#
# Both run the commit they were built from; neither installs issueyard from
# a registry.
ARG NODE_IMAGE=node:26-slim

FROM ${NODE_IMAGE} AS tooling
ARG PNPM_VERSION=12.8.1
# Native modules without a prebuild for the build's platform (utf-8-validate on
# linux-arm64) compile through node-gyp. Only this stage has the toolchain.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
# `ph build` runs tsc through pnpm, so pnpm stays on this stage's PATH (Q19).
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /app
# Keep the backup image independent of the Connect and Switchboard build.
# Both read the same frozen versions. A source change never copies all of
# the frontend tools into the PostgreSQL maintenance container.
FROM tooling AS backup-deps
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc package.json ./
COPY patches ./patches
COPY deploy/backup/package.json deploy/backup/package.json
RUN --mount=type=cache,id=issueyard-pnpm,target=/root/.local/share/pnpm/store \
    pnpm --filter @issueyard/backup-runtime install --prod --frozen-lockfile --ignore-scripts

FROM tooling AS dependencies
# The lockfile alone fills the store, so a source change doesn't redo the
# download; the cache mount keeps the store between builds.
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY patches ./patches
RUN --mount=type=cache,id=issueyard-pnpm,target=/root/.local/share/pnpm/store \
    pnpm fetch
COPY package.json ./
COPY deploy/backup/package.json deploy/backup/package.json
COPY packages/activity/package.json packages/activity/package.json
COPY packages/agent-client/package.json packages/agent-client/package.json
COPY packages/agent-sessions/package.json packages/agent-sessions/package.json
COPY packages/filters/package.json packages/filters/package.json
COPY packages/mcp-bridge/package.json packages/mcp-bridge/package.json
COPY packages/notify/package.json packages/notify/package.json
COPY packages/plan-anchors/package.json packages/plan-anchors/package.json
COPY packages/planning/package.json packages/planning/package.json
RUN --mount=type=cache,id=issueyard-pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --offline --frozen-lockfile
FROM dependencies AS build
COPY . .
# A Connect build empties dist/, so it runs first.
RUN NODE_ENV=production pnpm exec ph-cli run connect build \
 && NODE_ENV=production pnpm run build

# Keep dump and restore clients on the same major as the hosted database.
FROM postgres:16-bookworm AS backup
WORKDIR /app
COPY --from=tooling /usr/local/bin/node /usr/local/bin/node
COPY --from=backup-deps /app/node_modules ./node_modules
COPY --from=backup-deps /app/deploy/backup/node_modules ./deploy/backup/node_modules
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 \
 && rm -rf /var/lib/apt/lists/* && node --version && pg_dump --version
COPY deploy/backup ./deploy/backup
RUN ln -s deploy/backup /app/backup && node --input-type=module -e 'await import("./backup/attachments.ts");await import("./backup/databases.ts")'
ENTRYPOINT ["sh", "/app/backup/backup.sh"]

# The Switchboard. The project keeps ph-cli and Powerhouse in devDependencies,
# so node_modules can't be pruned without removing the runtime; the final
# stage still leaves out the sources, the tests and the docs.
FROM ${NODE_IMAGE} AS switchboard
ENV NODE_ENV=production PH_USER_DATA_DIR=/data
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Exercise the same Node exports and plugin resolution as an installed owner.
COPY --from=build /app/dist/hosts/switchboard/host.js ./hosts/switchboard/host.js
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
COPY --from=build /app/dist/browser /site/dist/browser
COPY --from=build /app/dist/offline-assets.json /site/dist/offline-assets.json
COPY deploy/connect/server.ts deploy/connect/config.ts ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/powerhouse.config.json').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "server.ts"]
