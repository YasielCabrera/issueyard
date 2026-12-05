// Q33 items 2 and 4 (Windows), on the installed app: installs the NSIS
// build per user, launches the installed exe as a person would, and then
// starts the staged stack on its own the way the shell would, with
// PH_USER_DATA_DIR at the shell's data folder. Always cleans up: uninstall,
// the data folders, both Credential Manager items.
//
//   node spikes/q33/window-installed.ts [--reuse-install]
//
// Writes to the real profile, so it runs only with the dev identifier.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  cleanup,
  httpStatus,
  installedDir,
  installerPath,
  keychainEntriesPresent,
  killByImage,
  killTree,
  phDir,
  report,
  requireDevIdentifier,
  shellLog,
  sleep,
  userData,
  waitFor,
  type CleanupReport,
} from "./window-lib.ts";

const SWITCHBOARD = "http://127.0.0.1:7879";
const CONNECT = "http://127.0.0.1:6879";

requireDevIdentifier();
const reuse =
  process.argv.includes("--reuse-install") && existsSync(installedDir);

const result: Record<string, unknown> = {};
let stack: ChildProcess | undefined;

function installerRun() {
  const started = Date.now();
  const run = spawnSync(installerPath, ["/S"], {
    stdio: "ignore",
    timeout: 600_000,
  });
  return {
    exitCode: run.status,
    seconds: Math.round((Date.now() - started) / 1000),
    installedFiles: existsSync(installedDir) ? readdirSync(installedDir) : [],
  };
}

try {
  const before = await cleanup({ keepInstall: reuse });
  result.cleanBefore = {
    removedFolders: before.removedFolders,
    removedCredentials: before.removedCredentials,
  };
  if (reuse) {
    result.install = { reused: true };
  } else {
    result.install = installerRun();
  }

  // 1. The installed exe, as a person launches it.
  const exe = path.join(installedDir, "ticket-landia.exe");
  const shell = spawn(exe, [], { stdio: "ignore", detached: true });
  shell.unref();
  const healthy = await waitFor(
    "the Switchboard's /health through the installed exe",
    async () => (await httpStatus(`${SWITCHBOARD}/health`)) === 200,
    90_000,
    3000,
  ).then(
    () => true,
    () => false,
  );
  const page = async (p: string) => {
    try {
      return await (await fetch(`${CONNECT}${p}`)).text();
    } catch {
      return undefined;
    }
  };
  const root = await page("/");
  const signInPage = await page("/sign-in.html");
  const log = existsSync(shellLog) ? readFileSync(shellLog, "utf8") : "";
  result.installedExe = {
    healthyWithin90s: healthy,
    switchboardStatus: await httpStatus(`${SWITCHBOARD}/health`),
    connectPageServed: root !== undefined,
    signInPageIsTheLoadingPage:
      root !== undefined && root === signInPage && !root.includes("sign-in.js"),
    nodeSidecarRunning: spawnSync(
      "tasklist",
      ["/FI", "IMAGENAME eq node.exe"],
      {
        encoding: "utf8",
      },
    ).stdout.includes(installedDir),
    shellLog: log.split(/\r?\n/).filter(Boolean),
    shellLogNamesStack: /sidecar|run project|data dir/.test(log),
    dataFolderCreated: existsSync(path.join(userData, ".ph")),
  };
  killByImage("ticket-landia.exe");
  await sleep(2000);

  // 2. The staged stack alone, as `stack_command` starts it.
  const stackDir = path.join(installedDir, "stack");
  const node = path.join(installedDir, "node.exe");
  const cli = path.join(
    stackDir,
    "node_modules",
    "@powerhousedao",
    "ph-run",
    "dist",
    "cli.mjs",
  );
  const output: string[] = [];
  stack = spawn(node, [cli, "run", "desktop"], {
    cwd: stackDir,
    env: {
      ...process.env,
      PH_USER_DATA_DIR: userData,
      PH_STOP_ON_STDIN: "1",
      NODE_ENV: "production",
      FEATURE_UNIFORM_RUNNERS_ENABLED: "1",
    },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  for (const stream of [stack.stdout, stack.stderr]) {
    stream?.on("data", (chunk) => output.push(String(chunk)));
  }
  const up = await waitFor(
    "the staged stack's /health",
    async () => (await httpStatus(`${SWITCHBOARD}/health`)) === 200,
    180_000,
    3000,
  ).then(
    () => true,
    () => false,
  );
  const claimStatus = up
    ? await httpStatus(`${SWITCHBOARD}/api/ticket-landia/bootstrap/claim`, {
        method: "POST",
      })
    : undefined;
  const text = output.join("");
  const secretsFile = path.join(phDir, "secrets.json");
  result.stagedStack = {
    healthy: up,
    claimWithoutTokenStatus: claimStatus,
    claimRouteExists: claimStatus === 401,
    userData,
    installRecordFolder: phDir,
    installRecordFolderExists: existsSync(phDir),
    secretsStore: /"event":"secrets_ready","store":"(\w+)"/.exec(text)?.[1],
    secretsFileExists: existsSync(secretsFile),
    keychainItemsPresent: keychainEntriesPresent(),
    bootstrapEvents: [...text.matchAll(/"component":"bootstrap"[^\n]*/g)].map(
      (m) => m[0].slice(0, 200),
    ),
    stackOutputTail: text.split(/\r?\n/).slice(-12),
  };
  stack.stdin?.end();
  await sleep(8000);
  killTree(stack.pid);
  stack = undefined;
} catch (error) {
  result.error = String(error);
}
killTree(stack?.pid);
const cleaned: CleanupReport = await cleanup();

const installed = result.installedExe as
  | { healthyWithin90s?: boolean }
  | undefined;
const staged = result.stagedStack as
  | {
      healthy?: boolean;
      claimRouteExists?: boolean;
      installRecordFolderExists?: boolean;
      keychainItemsPresent?: string[];
    }
  | undefined;
report({
  probe: "q33-window-installed",
  pass:
    installed?.healthyWithin90s === true &&
    staged?.healthy === true &&
    staged.claimRouteExists === true &&
    staged.installRecordFolderExists === true &&
    (staged.keychainItemsPresent?.length ?? 0) === 2 &&
    cleaned.leftovers.length === 0,
  ...result,
  cleanup: cleaned,
});
