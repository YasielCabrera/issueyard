import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const BIN = join(import.meta.dirname, "../bin.mjs");

describe("ticket-landia-mcp", () => {
  // AC 17-3
  it("runs with --help and names its two commands", () => {
    const run = spawnSync(process.execPath, [BIN, "--help"], {
      encoding: "utf8",
    });
    expect(run.status).toBe(0);
    expect(run.stderr).toContain("ticket-landia-mcp pair <server URL>");
    expect(run.stderr).toContain("ticket-landia-mcp serve");
  });

  it("refuses to pair with a URL that is neither https nor 127.0.0.1", () => {
    const run = spawnSync(
      process.execPath,
      [BIN, "pair", "http://example.com"],
      {
        encoding: "utf8",
      },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("neither https nor 127.0.0.1");
  });
});
