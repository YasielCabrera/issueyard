// Q33: what may the bootstrap plugin's transformServerOptions change?
//
// Usage: node spikes/q33/hook-experiment.ts [port]
// Writes a throwaway host, hosts/q33-probe/host.js: the desktop host's
// Switchboard member with its plugins, plus spikes/q33/observe-plugin.js.
// Starts it twice with a fresh PH_USER_DATA_DIR, the second time with a
// hand-written install record, and prints what the observe plugin saw. The
// observe plugin also tries to move the port to <port>+1. Removes the host.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  freshDataDir,
  projectRoot,
  startPhRun,
} from "../../tests/desktop/stack.ts";

const port = Number(process.argv[2] ?? 17_879);
const hostDir = path.join(projectRoot, "hosts", "q33-probe");
mkdirSync(hostDir, { recursive: true });
writeFileSync(
  path.join(hostDir, "host.js"),
  `// @ts-check
// Throwaway host written by spikes/q33/hook-experiment.ts.
import desktop from "../desktop/host.js";
import switchboard from "../switchboard/host.js";

const member = desktop.children["desktop-switchboard"];
export default {
  ...switchboard,
  name: "q33-probe",
  runner: {
    ...switchboard.runner,
    port: ${port},
    strictPort: true,
    plugins: [...(member.runner?.plugins ?? []), "./spikes/q33/observe-plugin.js"],
  },
  config: member.config,
  reactor: member.reactor,
};
`,
);

async function once(label: string, record?: object) {
  const dataDir = freshDataDir(`q33-${label}`);
  if (record) {
    const dir = path.join(dataDir, ".ph", "ticket-landia");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "install.json"), JSON.stringify(record));
  }
  const host = await startPhRun({
    args: ["q33-probe"],
    dataDir,
    readyUrls: [],
    env: { Q33_TRY_PORT: String(port + 1) },
  });
  const deadline = Date.now() + 120_000;
  while (!host.log().includes("Q33-OBSERVE") && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const health = async (p: number) =>
    fetch(`http://127.0.0.1:${p}/health`).then(
      (r) => r.status,
      () => "refused",
    );
  console.log(`## ${label}`);
  console.log(
    host
      .log()
      .split("\n")
      .find((l) => l.includes("Q33-OBSERVE")) ?? host.log().slice(-2000),
  );
  console.log(
    `/health on ${port}: ${await health(port)}; on ${port + 1}: ${await health(port + 1)}`,
  );
  await host.stop();
  rmSync(dataDir, { recursive: true, force: true });
}

try {
  await once("unclaimed");
  await once("claimed", {
    address: "0x00000000000000000000000000000000000000AA",
    claimedAt: "2026-12-01T00:00:00Z",
  });
} finally {
  rmSync(hostDir, { recursive: true, force: true });
}
