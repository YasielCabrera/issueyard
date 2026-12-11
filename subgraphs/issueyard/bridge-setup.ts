/**
 * The bridge's delivery to another machine of the user's tailnet (10 "The
 * bridge"): the bundle, and a setup script that downloads it and pairs with
 * `--install <client>`. Nothing but the checked host and client goes into
 * the script.
 */
import { join } from "node:path";

export const SETUP_CLIENTS = ["claude", "codex", "cursor"] as const;

const HOST =
  /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net(?::\d+)?|127\.0\.0\.1:\d+)$/;

/** The bundle `pnpm bridge:build` writes, staged into the app's stack. */
export function bridgeBundle(root = process.cwd()): string {
  return join(root, "hosts/desktop/bridge/issueyard-mcp.mjs");
}

export function setupScript(
  host: string | undefined,
  client: string | null,
): { status: 200 | 400; body: string } {
  const name = (host ?? "").toLowerCase();
  if (!HOST.test(name))
    return {
      status: 400,
      body: "Open this through the Mac's Tailscale name (*.ts.net) or 127.0.0.1.\n",
    };
  if (!SETUP_CLIENTS.includes(client as (typeof SETUP_CLIENTS)[number]))
    return {
      status: 400,
      body: `client takes ${SETUP_CLIENTS.join(", ")}.\n`,
    };
  const origin = `http://${name}`;
  return {
    status: 200,
    body: `import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
const origin = ${JSON.stringify(origin)};
const client = ${JSON.stringify(client)};
const dir = join(homedir(), ".config", "issueyard", "bin");
const file = join(dir, "issueyard-mcp.mjs");
const response = await fetch(origin + "/api/issueyard/bridge/issueyard-mcp.mjs");
if (!response.ok) {
  console.error("Can't download issueyard-mcp from " + origin + ": " + response.status);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
writeFileSync(file, Buffer.from(await response.arrayBuffer()), { mode: 0o755 });
console.error("Saved issueyard-mcp to " + file);
const run = spawnSync(process.execPath, [file, "pair", origin, "--install", client], { stdio: "inherit" });
process.exitCode = run.status ?? 1;
`,
  };
}
