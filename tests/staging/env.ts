// What a staging run reads from the environment (deploy/rehearsal/README.md
// lists them with an example). The suite is for a deployment someone set up
// by "Run your own home" (15), so nothing here has a default.
import { spawn } from "node:child_process";
import { composeArgs } from "./rehearsal/compose-line.ts";

export const stagingUrl = (process.env.TICKET_LANDIA_STAGING_URL ?? "").replace(
  /\/$/,
  "",
);

/** `TICKET_LANDIA_STAGING_REHEARSAL=1`: the stand-in compose of deploy/rehearsal, not a staging deployment. */
export const rehearsal = process.env.TICKET_LANDIA_STAGING_REHEARSAL === "1";

/** A staging test file wraps its tests in `describe.skipIf(!stagingEnabled)`. */
export const stagingEnabled = stagingUrl !== "";

export type Run = { code: number; output: string };

/** Runs `command` with `args`, as a person at the operator's shell would. */
export function run(
  command: string,
  args: string[],
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<Run> {
  // Asynchronous: in a rehearsal this process also hosts the Renown double,
  // which the containers call while a command runs.
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...options.env, MSYS_NO_PATHCONV: "1" },
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    const timer = setTimeout(
      () => child.kill("SIGKILL"),
      options.timeoutMs ?? 180_000,
    );
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, output });
    });
  });
}

/**
 * The operator's way into the deployment: the `docker compose` command line
 * that names its compose file, env file and project, e.g.
 * `docker compose -p home --env-file deploy/.env -f deploy/compose.yaml`.
 * Tests that restart a container, run a backup or read a volume need it; a
 * run without it skips them, which a report shows as skipped, never passed.
 */
export function operatorCompose():
  | ((args: string[], timeoutMs?: number) => Promise<Run>)
  | undefined {
  const line = (
    process.env.TICKET_LANDIA_STAGING_COMPOSE ??
    (rehearsal ? ["docker", ...composeArgs].join(" ") : "")
  ).trim();
  if (!line) return undefined;
  const [command, ...base] = line.split(/\s+/);
  return (args, timeoutMs) => run(command, [...base, ...args], { timeoutMs });
}
