// Writes .ph/ui/routes.gen.ts, the route tree ui/routes/tsconfig.json checks
// against. `ph-cli generate connect-routes` writes only the tree of
// hosts/connect/routes/; the connect host's `runner.routes` is ui/routes/.
import { realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// builder-tools is ph-cli's dependency, not ours, so it is not hoisted.
const phCli = realpathSync(
  join(projectRoot, "node_modules/@powerhousedao/ph-cli"),
);
const builderTools = join(dirname(phCli), "builder-tools/dist/index.mjs");
const { generateConnectRoutes } = await import(
  pathToFileURL(builderTools).href
);

await generateConnectRoutes(projectRoot, join(projectRoot, "ui/routes"));
