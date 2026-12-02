# The hosted Switchboard image of spec 15, reduced to what Q19 asks: Node,
# this checkout with its installed dependencies and its `ph build` output,
# the host files and plugins, and `ph run switchboard` as the entrypoint.
# spikes/q19/image.ts runs `ph build` on the host, then builds this with the
# repository root as the context: `ph build` inside node:26-slim fails,
# because it runs tsc through pnpm, which the image doesn't have (README).
# Not hardened: that is M9.
FROM node:26-slim
WORKDIR /app
COPY . .
ENV NODE_ENV=production PH_USER_DATA_DIR=/data
VOLUME /data
ENTRYPOINT ["node_modules/.bin/ph-cli", "run", "switchboard"]
