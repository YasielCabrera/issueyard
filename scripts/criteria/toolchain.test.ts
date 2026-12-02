import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { makeRepo } from "./fixture.ts";

type Runtime = { name: string; version: string; onFail: string };
type Manifest = {
  packageManager: string;
  engines: { node: string };
  devEngines: { runtime: Runtime };
  devDependencies: Record<string, string>;
};

const manifest = JSON.parse(readFileSync("package.json", "utf8")) as Manifest;

let cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups) {
    cleanup();
  }
  cleanups = [];
});

function install(runtime: Runtime): { status: number | null; output: string } {
  const made = makeRepo({
    "package.json": JSON.stringify({
      name: "toolchain-probe",
      version: "0.0.0",
      private: true,
      devEngines: { runtime },
    }),
  });
  cleanups.push(made.cleanup);
  const run = spawnSync("pnpm", ["install", "--offline"], {
    cwd: made.root,
    encoding: "utf8",
  });
  return { status: run.status, output: run.stdout + run.stderr };
}

describe("toolchain pins", () => {
  // AC 17-1
  it("fails pnpm install on a Node major the runtime range leaves out", () => {
    const { runtime } = manifest.devEngines;
    expect(runtime).toEqual({ name: "node", version: ">=24", onFail: "error" });
    expect(manifest.engines.node).toBe(runtime.version);
    expect(readFileSync(".node-version", "utf8").trim()).toBe("24");

    const nextMajor = Number(process.versions.node.split(".")[0]) + 1;
    const refused = install({ ...runtime, version: `>=${nextMajor}` });
    expect(refused.status).not.toBe(0);
    expect(refused.output).toContain(`requires Node.js >=${nextMajor}`);

    expect(install(runtime).status).toBe(0);
  });

  // AC 17-1
  it("runs the pnpm version that packageManager names", () => {
    const version = execFileSync("pnpm", ["--version"], { encoding: "utf8" });
    expect(manifest.packageManager).toBe(`pnpm@${version.trim()}`);
  });

  // AC 17-1
  it("runs the exact bun canary that devDependencies pins", () => {
    const pinned = manifest.devDependencies.bun;
    expect(pinned).toMatch(/^\d+\.\d+\.\d+-canary\.\d{8}\.\d+$/);
    // npm publishes each canary as <pin>+<commit>.
    const installed = JSON.parse(
      readFileSync("node_modules/bun/package.json", "utf8"),
    ) as { version: string };
    const [version, commit] = installed.version.split("+");
    expect(version).toBe(pinned);
    expect(commit).toMatch(/^[0-9a-f]{7,}$/);
    const revision = execFileSync("node_modules/.bin/bun", ["--revision"], {
      encoding: "utf8",
    });
    expect(revision.trim().split("+")[1]).toMatch(new RegExp(`^${commit}`));
  });
});
