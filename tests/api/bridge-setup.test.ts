import { request } from "node:http";
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bridgeBundle } from "../../subgraphs/issueyard/bridge-setup.js";
import { serverUrl } from "../harness/agents/index.js";
import { startTracker, type Tracker } from "../harness/tracker/index.js";

let tracker: Tracker;

beforeAll(async () => {
  process.env.ISSUEYARD_DESKTOP = "1";
  tracker = await startTracker();
}, 60_000);

afterAll(async () => {
  delete process.env.ISSUEYARD_DESKTOP;
  await tracker?.stop();
});

/** A GET with the Host header given, which fetch won't set. */
function get(path: string, host?: string) {
  const url = new URL(`${serverUrl(tracker)}/${path}`);
  return new Promise<{ status: number; type: string; body: string }>(
    (resolve, reject) => {
      const req = request(url, { headers: host ? { host } : {} }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (body += chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            type: String(res.headers["content-type"] ?? ""),
            body,
          }),
        );
      });
      req.on("error", reject);
      req.end();
    },
  );
}

describe("the bridge's setup script", () => {
  // AC 10-63
  it("pairs with the tailnet name it was fetched through and installs the client", async () => {
    const script = await get(
      "bridge/setup.mjs?client=claude",
      "Alice-Mac.tail1234.ts.net:7879",
    );
    expect(script.status).toBe(200);
    expect(script.type).toContain("text/javascript");
    expect(script.body).toContain(
      'const origin = "http://alice-mac.tail1234.ts.net:7879";',
    );
    expect(script.body).toContain('const client = "claude";');
    expect(script.body).toContain(
      '[file, "pair", origin, "--install", client]',
    );
    expect(script.body).toContain("homedir()");
  });

  // AC 10-63
  it("refuses another Host, and a client off the list", async () => {
    for (const host of [
      "evil.example",
      "100.114.184.124:7879",
      'x.ts.net:1";process.exit()//',
    ])
      expect((await get("bridge/setup.mjs?client=claude", host)).status).toBe(
        400,
      );
    for (const client of ["", "vim", "claude%22"])
      expect(
        (await get(`bridge/setup.mjs?client=${client}`, "a.b.ts.net")).status,
      ).toBe(400);
    expect(
      (await get("bridge/setup.mjs?client=codex", "127.0.0.1:7879")).status,
    ).toBe(200);
  });

  it("serves the bundle the build staged", async () => {
    const bundle = await get("bridge/issueyard-mcp.mjs");
    expect(bundle.status).toBe(existsSync(bridgeBundle()) ? 200 : 404);
    if (bundle.status === 200)
      expect(bundle.body.startsWith("#!/usr/bin/env node")).toBe(true);
  });
});
