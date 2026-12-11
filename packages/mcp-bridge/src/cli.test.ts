import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const BIN = join(import.meta.dirname, "../bin.mjs");

describe("issueyard-mcp", () => {
  // AC 17-3
  it("runs with --help and names its two commands", () => {
    const run = spawnSync(process.execPath, [BIN, "--help"], {
      encoding: "utf8",
    });
    expect(run.status).toBe(0);
    expect(run.stderr).toContain("issueyard-mcp pair <server URL>");
    expect(run.stderr).toContain("issueyard-mcp serve");
    expect(run.stderr).toContain("--lock-workspace");
  });

  // AC 10-24
  it("refuses to pair with a URL that is neither https nor 127.0.0.1", () => {
    const run = spawnSync(
      process.execPath,
      [BIN, "pair", "http://example.com"],
      {
        encoding: "utf8",
      },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      "neither https, 127.0.0.1 nor a Tailscale name",
    );
  });
});

describe("issueyard-mcp against a server above its version", () => {
  async function runAgainst(minimum: string, args: string[]) {
    const server = createServer((request, response) => {
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          data: { publicServerInfo: { minimumClientVersion: minimum } },
        }),
      );
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const child = spawn(
      process.execPath,
      [BIN, ...args.map((arg) => arg.replace("PORT", String(port)))],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const status = await new Promise<number | null>((done) =>
      child.on("close", done),
    );
    server.close();
    return { status, stderr };
  }

  // AC 15-9
  it("prints Update required and exits without pairing", async () => {
    const run = await runAgainst("99.0.0", [
      "pair",
      "http://127.0.0.1:PORT",
      "--code",
      "ABCDEFGHJK",
    ]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Update required");
    expect(run.stderr).toContain("99.0.0");
  });

  // AC 15-9
  it("goes on to pair when the server's minimum is met", async () => {
    const run = await runAgainst("1.0.0", [
      "pair",
      "http://127.0.0.1:PORT",
      "--code",
      "ABCDEFGHJK",
    ]);
    expect(run.stderr).not.toContain("Update required");
  });
});
