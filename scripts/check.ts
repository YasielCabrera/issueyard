// Every check that needs no test stack: the CI checks job and the pre-push
// hook run this one script, so a push is refused for exactly what CI would
// refuse. The route trees come first, because the type checks and the lint
// read them. The rest share no output files, so they run side by side, at
// most CHECK_JOBS at a time, and the script lists every failure.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { readMilestone } from "./criteria/milestone.ts";

type Step = { name: string; command: string[] };
type Result = { step: Step; ok: boolean; seconds: number; output: string };

const root = join(import.meta.dirname, "..");
const bin = (name: string) => join(root, "node_modules", ".bin", name);
const JOBS = Number(process.env.CHECK_JOBS ?? availableParallelism() + 2);
const grouped = Boolean(process.env.GITHUB_ACTIONS);

const milestone = readMilestone(root, process.env.MILESTONE);
const hosts = readdirSync(join(root, "hosts"))
  .filter((host) => existsSync(join(root, "hosts", host, "host.js")))
  .toSorted();

const routeTrees: Step[] = [
  {
    name: "connect routes",
    command: [bin("ph-cli"), "generate", "connect-routes"],
  },
  { name: "ui route tree", command: ["node", "ui/route-tree.mjs"] },
];

const bunCheck = (...args: string[]) => [
  bin("bun"),
  "check",
  "--no-script",
  ...args,
];

const checks: Step[] = [
  { name: "types", command: bunCheck() },
  { name: "types: hosts", command: bunCheck("-p", "hosts") },
  {
    name: "types: ui/routes",
    command: bunCheck("-p", "ui/routes/tsconfig.json"),
  },
  {
    name: "lint",
    command: [
      bin("bun"),
      "lint",
      "--no-script",
      "--type-aware",
      "--type-check",
    ],
  },
  { name: "format", command: [bin("oxfmt"), "--check"] },
  { name: "models", command: [bin("ph-cli"), "model", "check"] },
  ...hosts.map((host) => ({
    name: `host ${host}`,
    command: [bin("ph-cli"), "host", "check", host],
  })),
  { name: "links", command: ["node", "scripts/check-links.ts", "docs/specs"] },
  { name: "criteria", command: ["node", "scripts/criteria/main.ts"] },
  {
    name: "perf",
    command: [bin("vitest"), "run", "--passWithNoTests", "tests/perf/"],
  },
  milestone >= 8
    ? {
        name: "topology",
        command: [bin("vitest"), "run", "--passWithNoTests", "tests/topology/"],
      }
    : {
        name: "topology",
        command: [
          "node",
          "-e",
          `console.log("The topology layer starts in M8; MILESTONE is ${milestone}.")`,
        ],
      },
];

function run(step: Step): Promise<Result> {
  const started = performance.now();
  return new Promise((resolve) => {
    const [file, ...args] = step.command;
    const child = spawn(file, args, {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, FORCE_COLOR: grouped ? "1" : "0" },
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", (error) => (output += String(error)));
    child.on("close", (code) => {
      resolve({
        step,
        ok: code === 0,
        seconds: (performance.now() - started) / 1000,
        output,
      });
    });
  });
}

async function runAll(steps: Step[]): Promise<Result[]> {
  const results: Result[] = [];
  const queue = [...steps];
  const worker = async () => {
    for (let step = queue.shift(); step; step = queue.shift()) {
      const result = await run(step);
      console.log(
        `${result.ok ? "ok  " : "FAIL"} ${step.name} (${result.seconds.toFixed(1)} s)`,
      );
      results.push(result);
    }
  };
  await Promise.all(Array.from({ length: JOBS }, worker));
  return results;
}

const started = performance.now();
const results = [...(await runAll(routeTrees)), ...(await runAll(checks))];
const failed = results.filter((result) => !result.ok);
for (const { step, output } of failed) {
  const title = `${step.name}: ${step.command.join(" ")}`;
  console.log(grouped ? `::group::${title}` : `\n--- ${title}`);
  console.log(output.trimEnd());
  if (grouped) {
    console.log("::endgroup::");
    console.log(`::error::${step.name} failed`);
  }
}
const seconds = ((performance.now() - started) / 1000).toFixed(1);
console.log(
  `\n${results.length} checks in ${seconds} s, ${failed.length} failed${failed.length > 0 ? `: ${failed.map(({ step }) => step.name).join(", ")}` : ""}`,
);
process.exitCode = failed.length === 0 ? 0 : 1;
