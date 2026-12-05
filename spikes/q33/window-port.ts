// Q33 item 3, in the native window: can the shell start the stack with the
// Switchboard on a port the user asks for? Two starts of `ph run desktop dev`
// under the shell, one with TICKET_LANDIA_SWITCHBOARD_PORT in the
// environment, one with `port` in install.json, each asking for 17979. The
// shell passes no `--switchboard-port`, so the bootstrap can only log
// `port_override_not_applied`.
//
//   node --import ./tests/harness/register-native-ts.mjs spikes/q33/window-port.ts
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { startDevWindow, SWITCHBOARD_URL } from "./window-dev.ts";
import {
  cleanup,
  httpStatus,
  phDir,
  report,
  requireDevIdentifier,
} from "./window-lib.ts";

requireDevIdentifier();
const ASKED = 17979;

async function start(
  label: string,
  env: Record<string, string>,
  record?: object,
) {
  await cleanup();
  if (record) {
    mkdirSync(phDir, { recursive: true });
    writeFileSync(path.join(phDir, "install.json"), JSON.stringify(record));
  }
  const entry: Record<string, unknown> = { label, asked: ASKED };
  const devWindow = await startDevWindow(env);
  try {
    const output = devWindow.output();
    entry.boundOnDefault =
      (await httpStatus(`${SWITCHBOARD_URL}/health`)) === 200;
    entry.boundOnAsked =
      (await httpStatus(`http://127.0.0.1:${ASKED}/health`)) === 200;
    entry.log = [
      ...output.matchAll(/"event":"port_override_not_applied"[^\n]*/g),
    ].map((match) => match[0].slice(0, 300));
    entry.overrideNotApplied = entry.log && (entry.log as string[]).length > 0;
  } finally {
    devWindow.stop();
  }
  return entry;
}

const runs: Record<string, unknown>[] = [];
let failure: string | undefined;
try {
  runs.push(
    await start("environment", {
      TICKET_LANDIA_SWITCHBOARD_PORT: String(ASKED),
    }),
  );
  runs.push(await start("install-record", {}, { port: ASKED }));
} catch (error) {
  failure = String(error);
}
const cleaned = await cleanup();

report({
  probe: "q33-window-port",
  pass:
    runs.length === 2 &&
    runs.every((run) => run.boundOnAsked === true) &&
    cleaned.leftovers.length === 0,
  powerhouse: "6.3.0-dev.17",
  shell: "ph-desktop-shell 0.1.2, tauri 2.13.0",
  date: new Date().toISOString().slice(0, 10),
  runs,
  ...(failure ? { error: failure } : {}),
  cleanup: cleaned,
});
