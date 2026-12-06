// What a staging run reads from the environment (deploy/rehearsal/README.md
// lists them with an example). The suite is for a deployment someone set up
// by "Run your own home" (15), so nothing here has a default.
import { spawnSync } from "node:child_process";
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
  options: { timeoutMs?: number; input?: string; env?: NodeJS.ProcessEnv } = {},
): Run {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: options.timeoutMs ?? 180_000,
    maxBuffer: 64 * 1024 * 1024,
    input: options.input,
    env: { ...process.env, ...options.env, MSYS_NO_PATHCONV: "1" },
  });
  return {
    code: result.status ?? -1,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

/**
 * The operator's way into the deployment: the `docker compose` command line
 * that names its compose file, env file and project, e.g.
 * `docker compose -p home --env-file deploy/.env -f deploy/compose.yaml`.
 * Tests that restart a container, run a backup or read a volume need it; a
 * run without it skips them, which a report shows as skipped, never passed.
 */
export function operatorCompose():
  | ((args: string[], timeoutMs?: number) => Run)
  | undefined {
  const line = (
    process.env.TICKET_LANDIA_STAGING_COMPOSE ??
    (rehearsal ? ["docker", ...composeArgs].join(" ") : "")
  ).trim();
  if (!line) return undefined;
  const [command, ...base] = line.split(/\s+/);
  return (args, timeoutMs) => run(command!, [...base, ...args], { timeoutMs });
}
