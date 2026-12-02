// The CI check job and the pre-push hook run this one script, so a push is
// refused for exactly what CI would refuse. The route trees come first: the
// type checks and the lint read them. Everything after them is independent,
// so it runs side by side, at most JOBS at a time to bound memory.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { availableParallelism } from "node:os";

type Step = { name: string; command: string[] };

const bin = (name: string) => `node_modules/.bin/${name}`;
const JOBS = Number(
  process.env.CHECK_JOBS ?? Math.min(6, availableParallelism()),
);

const routeTrees: Step[] = [
  {
    name: "connect routes",
    command: [bin("ph-cli"), "generate", "connect-routes"],
  },
  { name: "ui route tree", command: ["node", "ui/route-tree.mjs"] },
];

const hosts = readdirSync("hosts").filter((host) =>
  existsSync(`hosts/${host}/host.js`),
);

const checks: Step[] = [
  { name: "types", command: [bin("bun"), "check", "--no-script"] },
  {
    name: "types: hosts",
    command: [bin("bun"), "check", "--no-script", "-p", "hosts"],
  },
  {
    name: "types: ui/routes",
    command: [
      bin("bun"),
      "check",
      "--no-script",
      "-p",
      "ui/routes/tsconfig.json",
    ],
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
];

type Result = { step: Step; code: number; output: string; ms: number };

function run(step: Step): Promise<Result> {
  const started = performance.now();
  return new Promise((resolve) => {
    const [file, ...args] = step.command;
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", (error) => {
      output += String(error);
    });
    child.on("close", (code) => {
      resolve({
        step,
        code: code ?? 1,
        output,
        ms: performance.now() - started,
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
      const seconds = (result.ms / 1000).toFixed(1);
      console.log(
        `${result.code === 0 ? "ok  " : "FAIL"} ${step.name} (${seconds} s)`,
      );
      results.push(result);
    }
  };
  await Promise.all(Array.from({ length: JOBS }, worker));
  return results;
}

const results = [...(await runAll(routeTrees)), ...(await runAll(checks))];
const failed = results.filter((result) => result.code !== 0);
for (const { step, output } of failed) {
  console.log(
    `\n--- ${step.name}: ${step.command.join(" ")}\n${output.trimEnd()}`,
  );
}
process.exitCode = failed.length === 0 ? 0 : 1;
