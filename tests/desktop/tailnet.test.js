import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  createTailnet,
  SYNC_PATHS,
} from "../../hosts/desktop/plugins/tailnet.js";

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
  const file = path.join(dir, `tailscale-${count++}.mjs`);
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

  // AC 10-63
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
      sync: { url: null },
    });
  });

  const NAME = "alice-mac.tail1234.ts.net";
  /** @param {string} p */
  const here = (p) => `http://127.0.0.1:7879${p}`;
  /** @param {readonly string[]} paths */
  const https = (paths) => ({
    TCP: { 443: { HTTPS: true } },
    Web: {
      [`${NAME}:443`]: {
        Handlers: Object.fromEntries(paths.map((p) => [p, { Proxy: here(p) }])),
      },
    },
  });
  /** A CLI whose Serve config changes as `serve --set-path` adds to it. @param {object} serve */
  const servingCli = (serve) => {
    const state = path.join(dir, `serve-${count}.json`);
    writeFileSync(state, JSON.stringify(serve));
    return fakeCli({
      raw: `import { readFileSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2);
const file = ${JSON.stringify(state)};
const serve = JSON.parse(readFileSync(file, "utf8"));
if (a[0] === "status") console.log(${JSON.stringify(JSON.stringify(STATUS))});
else if (a[1] === "status") console.log(JSON.stringify(serve));
else {
  const path = a.find((x) => x.startsWith("--set-path=")).slice(11);
  if (!a.includes("--bg") || !a.includes("--https=443")) process.exit(1);
  serve.TCP = { 443: { HTTPS: true } };
  serve.Web ??= {};
  serve.Web["${NAME}:443"] ??= { Handlers: {} };
  serve.Web["${NAME}:443"].Handlers[path] = { Proxy: a.at(-1) };
  writeFileSync(file, JSON.stringify(serve));
}`,
    });
  };

  it("shares every sync path over https, and does nothing the second time", async () => {
    const tailnet = resolver(servingCli({}));
    expect((await tailnet.status()).sync).toEqual({ url: null });
    expect((await tailnet.share()).sync).toEqual({ url: `https://${NAME}` });
    expect((await tailnet.share()).sync).toEqual({ url: `https://${NAME}` });
  }, 30_000);

  it("offers no address a phone can't sync with: plain http, or a path missing", async () => {
    const all = https(SYNC_PATHS);
    const http = resolver(
      fakeCli({ serve: { ...all, TCP: { 443: { HTTP: true } } } }),
    );
    expect((await http.status()).sync).toEqual({ url: null });
    const partial = resolver(fakeCli({ serve: https(SYNC_PATHS.slice(1)) }));
    expect((await partial.status()).sync).toEqual({ url: null });
  });

  it("leaves another app's path alone", async () => {
    const serve = https([]);
    serve.Web[`${NAME}:443`].Handlers = {
      "/d": { Proxy: "http://127.0.0.1:9000" },
    };
    const tailnet = resolver(servingCli(serve));
    expect(await tailnet.share()).toMatchObject({
      conflicts: ["/d"],
      sync: { url: null },
    });
    expect((await tailnet.status()).sync).toEqual({ url: null });
  });

  it("names the page that turns HTTPS on when the tailnet has it off", async () => {
    const tailnet = createTailnet({
      bin: fakeCli({
        raw: `const a = process.argv.slice(2);
if (a[0] === "status") console.log(${JSON.stringify(JSON.stringify(STATUS))});
else if (a[1] === "status") console.log("{}");
else {
  console.log("Serve is not enabled on your tailnet.\\nTo enable, visit:\\n\\n  https://login.tailscale.com/f/serve?node=n1\\n");
  setTimeout(() => {}, 60000);
}`,
      }),
      port: 7879,
      owner: () => "0xowner",
      shareTimeoutMs: 3000,
    });
    expect((await tailnet.share()).enableUrl).toBe(
      "https://login.tailscale.com/f/serve?node=n1",
    );
  }, 30_000);
});
