// The checks job (AGENTS.md, "CI under two minutes"): every check runs, side
// by side where they share no files, and the job lists every failure.
//
//   node scripts/ci/checks.ts
//
// `pnpm tsc` and `pnpm lint` both regenerate the route tree, so they run one
// after the other in one lane; every other check has a lane of its own.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readMilestone } from "../criteria/milestone.ts";

const root = join(import.meta.dirname, "..", "..");

type Check = { name: string; command: string };
type Result = Check & { ok: boolean; seconds: number; output: string };

const milestone = readMilestone(root, process.env.MILESTONE);
const hosts = readdirSync(join(root, "hosts"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((host) => readdirSync(join(root, "hosts", host)).includes("host.js"))
  .sort();

const lanes: Check[][] = [
  [
    { name: "tsc", command: "pnpm tsc" },
    { name: "lint", command: "pnpm lint" },
  ],
  [{ name: "format", command: "pnpm format:check" }],
  [{ name: "model check", command: "pnpm exec ph-cli model check" }],
  ...hosts.map((host) => [
    {
      name: `host check ${host}`,
      command: `pnpm exec ph-cli host check ${host}`,
    },
  ]),
  [{ name: "links", command: "pnpm check:links" }],
  [{ name: "criteria", command: "pnpm criteria" }],
  [{ name: "perf", command: "pnpm test:perf" }],
  milestone >= 8
    ? [{ name: "topology", command: "pnpm test:topology" }]
    : [
        {
          name: "topology",
          command: `echo "The topology layer starts in M8; MILESTONE is ${milestone}."`,
        },
      ],
];

function runCheck(check: Check): Promise<Result> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(check.command, {
      cwd: root,
      shell: true,
      env: { ...process.env, FORCE_COLOR: "1" },
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("close", (code) =>
      resolve({
        ...check,
        ok: code === 0,
        seconds: (Date.now() - started) / 1000,
        output,
      }),
    );
  });
}

async function runLane(lane: Check[]): Promise<Result[]> {
  const results: Result[] = [];
  for (const check of lane) results.push(await runCheck(check));
  return results;
}

const started = Date.now();
const results = (await Promise.all(lanes.map(runLane))).flat();
const grouped = !!process.env.GITHUB_ACTIONS;
for (const result of results) {
  const title = `${result.ok ? "ok  " : "FAIL"} ${result.name} (${result.seconds.toFixed(1)} s): ${result.command}`;
  console.log(grouped ? `::group::${title}` : `\n${title}`);
  process.stdout.write(result.output);
  if (grouped) console.log("::endgroup::");
}
const failed = results.filter((result) => !result.ok);
console.log(
  `\n${results.length} checks in ${((Date.now() - started) / 1000).toFixed(1)} s, ${failed.length} failed`,
);
for (const result of failed) {
  console.log(
    grouped
      ? `::error::${result.name} failed: ${result.command}`
      : `  failed: ${result.name}`,
  );
}
process.exitCode = failed.length > 0 ? 1 : 0;
