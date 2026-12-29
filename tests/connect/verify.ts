// No existing user data or production registry is used in qualification.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildHost } from "./build-host.ts";
import { focusedHost } from "./host-cache.ts";
import { scaleBudgetMs } from "./scale-budget.ts";
import { buildDesktopStack, projectRoot } from "../desktop/stack.ts";

const mode = process.argv[2] ?? "full";
if (!["full", "quick", "scale"].includes(mode))
  throw new Error("Choose full, quick or scale");
const scale =
  process.env.ISSUEYARD_CONNECT_SCALE ?? (mode === "scale" ? "64" : undefined);
if (scale !== undefined) {
  if (mode === "quick")
    throw new Error("Use pnpm verify:connect:scale for a signed fixture");
  scaleBudgetMs(Number(scale));
}
const desktopOnly =
  mode === "scale" && process.env.ISSUEYARD_DESKTOP_SCALE === "1";
const fixture = mkdtempSync(join(tmpdir(), "issueyard-qualification-"));
try {
  if (!desktopOnly || !process.env.ISSUEYARD_RELEASE_FIXTURES)
    buildDesktopStack();
  const env = {
    ...process.env,
    ISSUEYARD_SKIP_SLOW: "",
    ISSUEYARD_CONNECT_SCALE: scale,
  };
  if (!desktopOnly) {
    const target = join(fixture, "independent");
    // Keep one immutable tarball throughout this run.
    const archive = process.env.ISSUEYARD_CONNECT_ARCHIVE
      ? resolve(process.env.ISSUEYARD_CONNECT_ARCHIVE)
      : join(
          fixture,
          execFileSync(
            "npm",
            ["pack", "--silent", "--pack-destination", fixture],
            { cwd: projectRoot, encoding: "utf8", timeout: 90_000 },
          )
            .trim()
            .split("\n")
            .at(-1)!,
        );
    let host = target;
    if (mode === "full") {
      buildHost(host);
    } else {
      host = focusedHost(projectRoot, target);
    }
    Object.assign(env, {
      ISSUEYARD_CONNECT_ARCHIVE: archive,
      ISSUEYARD_CONNECT_FIXTURE: host,
    });
  }
  const tests =
    mode === "full"
      ? "tests/connect"
      : mode === "quick"
        ? "tests/connect/round-trip.test.ts"
        : "tests/connect/scale.test.ts";
  // Each file has its own profile, owner and test ports. Isolate timed runs.
  const workers =
    scale === undefined && process.env.ISSUEYARD_CONNECT_SOAK !== "1" ? 2 : 1;
  execFileSync(
    "pnpm",
    [
      "exec",
      "vitest",
      "run",
      "--maxWorkers=" + workers,
      ...(scale !== undefined || process.env.ISSUEYARD_CONNECT_SOAK === "1"
        ? ["--reporter=verbose"]
        : []),
      tests,
    ],
    { cwd: projectRoot, stdio: "inherit", env },
  );
} finally {
  rmSync(fixture, { recursive: true, force: true, maxRetries: 4 });
}
