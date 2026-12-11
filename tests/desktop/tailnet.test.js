import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createTailnet } from "../../hosts/desktop/plugins/tailnet.js";

const dir = mkdtempSync(path.join(tmpdir(), "tailnet-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SELF = 4024455206623258;
const OTHER = 77;

/** @param {Record<string, unknown>} node */
const whois = (node) => ({
  Node: {
    Name: "alice-win.tail1234.ts.net.",
    ComputedName: "alice-win",
    User: SELF,
    Hostinfo: { OS: "windows" },
    ...node,
  },
});

const STATUS = {
  BackendState: "Running",
  Self: { DNSName: "alice-mac.tail1234.ts.net.", UserID: SELF },
};

let count = 0;
/**
 * @param {{ whois?: Record<string, unknown>, serve?: unknown, raw?: string }} answers
 */
function fakeCli(answers) {
  const file = path.join(dir, `tailscale-${count++}`);
  const body =
    answers.raw ??
    `const a = process.argv.slice(2);
const answers = ${JSON.stringify({ status: STATUS, ...answers })};
if (process.env.SHLVL !== "1") { console.log("The Tailscale GUI failed to start"); process.exit(0); }
const out = a[0] === "status" ? answers.status
  : a[0] === "whois" ? answers.whois?.[a[2]]
  : a[0] === "serve" ? answers.serve : undefined;
if (out === undefined) process.exit(1);
console.log(JSON.stringify(out));`;
  writeFileSync(file, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}

/**
 * @param {string} bin
 * @param {number} [timeoutMs]
 */
const resolver = (bin, timeoutMs) =>
  createTailnet({ bin, port: 7879, owner: () => "0xowner", timeoutMs });

/** @param {string | undefined} forwarded */
const request = (forwarded, remoteAddress = "127.0.0.1") => ({
  socket: { remoteAddress },
  headers: forwarded === undefined ? {} : { "x-forwarded-for": forwarded },
});

describe("the tailnet resolver", () => {
  it("names the user's own untagged device from WhoIs", async () => {
    const tailnet = resolver(
      fakeCli({ whois: { "100.114.184.124": whois({}) } }),
    );
    expect(await tailnet.callerOf(request("100.114.184.124"))).toEqual({
      device: "alice-win",
      os: "windows",
      dnsName: "alice-win.tail1234.ts.net",
    });
  });

  // AC 10-62
  it("refuses another user's, a tagged and a shared device", async () => {
    const tailnet = resolver(
      fakeCli({
        whois: {
          "100.64.0.1": whois({ User: OTHER }),
          "100.64.0.2": whois({ Tags: ["tag:server"] }),
          "100.64.0.3": whois({ Sharer: OTHER }),
        },
      }),
    );
    for (const ip of ["100.64.0.1", "100.64.0.2", "100.64.0.3"])
      expect(await tailnet.callerOf(request(ip))).toBe(null);
  });

  it("refuses a request without X-Forwarded-For, or not over loopback", async () => {
    const tailnet = resolver(
      fakeCli({ whois: { "100.114.184.124": whois({}) } }),
    );
    expect(await tailnet.callerOf(request(undefined))).toBe(null);
    expect(
      await tailnet.callerOf(request("100.114.184.124", "100.114.184.124")),
    ).toBe(null);
  });

  it("reads the last X-Forwarded-For entry, which Serve appends", async () => {
    const tailnet = resolver(
      fakeCli({
        whois: {
          "100.64.0.9": whois({ User: OTHER, ComputedName: "mallory" }),
          "100.114.184.124": whois({}),
        },
      }),
    );
    expect(
      (await tailnet.callerOf(request("100.114.184.124, 100.64.0.9")))?.device,
    ).toBe(undefined);
    expect(
      (await tailnet.callerOf(request("100.64.0.9, 100.114.184.124")))?.device,
    ).toBe("alice-win");
  });

  it("treats the GUI error text with exit 0 as no Tailscale", async () => {
    const tailnet = resolver(
      fakeCli({
        raw: 'console.log("The Tailscale GUI failed to start: CLIError error 3"); process.exit(0);',
      }),
    );
    expect(await tailnet.callerOf(request("100.114.184.124"))).toBe(null);
    expect((await tailnet.status()).state).toBe("unavailable");
  });

  it("treats a CLI that hangs as no Tailscale", async () => {
    const tailnet = resolver(
      fakeCli({ raw: "setTimeout(() => {}, 10000);" }),
      300,
    );
    expect(await tailnet.callerOf(request("100.114.184.124"))).toBe(null);
  });

  it("reports the URL Serve proxies to this Switchboard, and the paths it misses", async () => {
    const proxy = (/** @type {string} */ p) => ({
      Proxy: `http://127.0.0.1:7879${p}`,
    });
    const tailnet = resolver(
      fakeCli({
        serve: {
          TCP: { 7879: { HTTP: true } },
          Web: {
            "alice-mac.tail1234.ts.net:7879": {
              Handlers: {
                "/api/issueyard": proxy("/api/issueyard"),
                "/attachments": proxy("/attachments"),
              },
            },
          },
        },
      }),
    );
    expect(await tailnet.status()).toEqual({
      state: "running",
      dnsName: "alice-mac.tail1234.ts.net",
      serving: "http://alice-mac.tail1234.ts.net:7879",
      missing: ["/graphql/issueyard-public"],
    });
  });
});
