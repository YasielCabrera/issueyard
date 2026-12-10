#!/usr/bin/env node
// Bundles the `issueyard-mcp` bridge into one file the desktop app carries:
// `hosts/desktop/bridge/issueyard-mcp.mjs`. The desktop runner stages all of
// `hosts/` into the app, so the installed app runs it with its own Node.
// `@napi-rs/keyring` stays external: it's native, the stack's node_modules
// may hold it, and without it the bridge keeps keys in its file store.
// `node scripts/build-bridge.mjs [<output file>]`
import { chmodSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const output = process.argv[2]
  ? resolve(process.argv[2])
  : join(root, "hosts/desktop/bridge/issueyard-mcp.mjs");

const ENTRY_ID = "\0issueyard-mcp-entry";
const cli = join(root, "packages/mcp-bridge/src/cli.ts");

await build({
  input: ENTRY_ID,
  platform: "node",
  external: [/^node:/, /^@napi-rs\/keyring(\/|$)/],
  plugins: [
    {
      name: "issueyard-mcp-entry",
      resolveId: (id) => (id === ENTRY_ID ? id : null),
      load: (id) =>
        id === ENTRY_ID
          ? `import { main } from ${JSON.stringify(cli)};\n` +
            "process.exitCode = await main(process.argv.slice(2));\n"
          : null,
    },
  ],
  output: {
    file: output,
    format: "esm",
    codeSplitting: false,
    banner: "#!/usr/bin/env node",
    minify: false,
  },
  logLevel: "warn",
});
chmodSync(output, 0o755);
console.log(`bridge: ${output}`);
