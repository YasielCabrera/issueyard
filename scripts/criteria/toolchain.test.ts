import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makeRepo } from "./fixture.ts";

type Runtime = { name: string; version: string; onFail: string };
type Manifest = {
  packageManager: string;
  engines: { node: string };
  devEngines: { runtime: Runtime };
};

const manifest = JSON.parse(readFileSync("package.json", "utf8")) as Manifest;

function install(runtime: Runtime): { status: number | null; output: string } {
  const cwd = makeRepo({
    "package.json": JSON.stringify({
      name: "toolchain-probe",
      version: "0.0.0",
      private: true,
      devEngines: { runtime },
    }),
  });
  const run = spawnSync("pnpm", ["install", "--offline"], {
    cwd,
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
  });

  // AC 17-1
  it("runs the pnpm version that packageManager names", () => {
    const version = execFileSync("pnpm", ["--version"], { encoding: "utf8" });
    expect(manifest.packageManager).toBe(`pnpm@${version.trim()}`);
  });
});
