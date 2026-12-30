// @ts-check
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { installDir, readInstallRecord } from "./bootstrap.js";

export const TAILNET = Symbol.for("issueyard.tailnet");

/** The paths Issueyard serves through Tailscale Serve for a remote bridge. */
export const SERVED_PATHS = [
  "/api/issueyard",
  "/attachments",
  "/graphql/issueyard-public",
];

/** The paths another device's reactor syncs through: the bridge's, the drives and the API. */
export const SYNC_PATHS = [
  ...SERVED_PATHS,
  "/d",
  "/graphql/r",
  "/graphql/issueyard",
  "/graphql/subscriptions",
];

const CANDIDATES = [
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
];

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * @typedef {object} TailnetCaller
 * @property {string} device
 * @property {string} os
 * @property {string} dnsName
 */

/**
 * @typedef {object} TailnetStatus
 * @property {"unavailable" | "stopped" | "running"} state
 * @property {string | null} dnsName
 * @property {string | null} serving The URL a remote bridge pairs with, when Serve proxies the API to this Switchboard.
 * @property {string[]} missing Paths of SERVED_PATHS that Serve doesn't proxy to this Switchboard.
 * @property {{ url: string | null }} sync The https URL another device syncs with, when Serve proxies every path of SYNC_PATHS.
 */

/** @typedef {TailnetStatus & { enableUrl?: string, conflicts?: string[] }} ShareResult */

/**
 * @typedef {object} Tailnet
 * @property {(req: { socket?: { remoteAddress?: string | undefined }, headers: Record<string, string | string[] | undefined> }) => Promise<TailnetCaller | null>} callerOf
 * @property {() => Promise<TailnetStatus>} status
 * @property {() => Promise<ShareResult>} share Adds the paths of SYNC_PATHS to Serve, over https.
 * @property {() => string | null} owner
 * @property {() => string | null} origin This Switchboard's own loopback address.
 */

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @param {(path: string) => boolean} [exists]
 */
export function tailscaleBinary(env = process.env, exists = existsSync) {
  if (env.ISSUEYARD_TAILSCALE_BIN) return env.ISSUEYARD_TAILSCALE_BIN;
  return CANDIDATES.find((path) => exists(path)) ?? "tailscale";
}

/**
 * On macOS the CLI needs `SHLVL=1`: without it, it prints a GUI error and
 * still exits 0. A `.mjs` CLI, such as a test's, runs in Node.
 * @param {string} bin
 * @param {string[]} args
 * @param {number} timeoutMs
 * @returns {Promise<{ ok: boolean, output: string, printed: string }>} `printed` has stderr too.
 */
function run(bin, args, timeoutMs) {
  const script = bin.endsWith(".mjs");
  return new Promise((resolve) => {
    try {
      execFile(
        script ? process.execPath : bin,
        script ? [bin, ...args] : args,
        {
          timeout: timeoutMs,
          env: { ...process.env, SHLVL: "1" },
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
        },
        (error, stdout, stderr) =>
          resolve({
            ok: !error,
            output: stdout,
            printed: `${stdout}\n${stderr}`,
          }),
      );
    } catch {
      resolve({ ok: false, output: "", printed: "" });
    }
  });
}

/**
 * @param {string} bin
 * @param {string[]} args
 * @param {number} timeoutMs
 * @returns {Promise<any>}
 */
async function runJson(bin, args, timeoutMs) {
  const { ok, output } = await run(bin, args, timeoutMs);
  if (!ok) return null;
  try {
    const value = JSON.parse(output);
    return typeof value === "object" && value !== null ? value : null;
  } catch {
    return null;
  }
}

/** 100.64.0.0/10 or fd7a:115c:a1e0::/48. @param {string} ip */
export function isTailnetAddress(ip) {
  const v4 = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(ip);
  if (v4) return Number(v4[1]) >= 64 && Number(v4[1]) <= 127;
  return /^fd7a:115c:a1e0:/i.test(ip);
}

/** @param {string | string[] | undefined} header */
function lastForwarded(header) {
  const list = (Array.isArray(header) ? header.join(",") : (header ?? ""))
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return list.at(-1);
}

/** @param {unknown} name */
const bare = (name) =>
  typeof name === "string" && name ? name.replace(/\.$/, "") : null;

/** @param {number | undefined} port @param {string} path */
const target = (port, path) => `http://127.0.0.1:${port}${path}`;

/**
 * @param {any} config
 * @param {number | undefined} port
 */
function servedUrl(config, port) {
  for (const [hostPort, web] of Object.entries(config?.Web ?? {})) {
    const handlers = /** @type {Record<string, { Proxy?: string }>} */ (
      /** @type {any} */ (web)?.Handlers ?? {}
    );
    const proxies = (/** @type {string} */ path) =>
      (handlers[path]?.Proxy ?? "").replace(/\/$/, "") === target(port, path);
    if (!port || !proxies(SERVED_PATHS[0])) continue;
    const servePort = hostPort.split(":").at(-1) ?? "";
    const https = config?.TCP?.[servePort]?.HTTPS === true;
    const host =
      https && servePort === "443" ? hostPort.replace(/:443$/, "") : hostPort;
    return {
      url: `${https ? "https" : "http"}://${host}`,
      missing: SERVED_PATHS.filter((path) => !proxies(path)),
    };
  }
  return { url: null, missing: SERVED_PATHS };
}

/**
 * The https address that proxies every path of SYNC_PATHS here. An app on a
 * phone can't call plain http.
 * @param {any} config
 * @param {number | undefined} port
 */
function syncUrl(config, port) {
  for (const [hostPort, web] of Object.entries(config?.Web ?? {})) {
    const servePort = hostPort.split(":").at(-1) ?? "";
    if (!port || config?.TCP?.[servePort]?.HTTPS !== true) continue;
    const handlers = /** @type {any} */ (web)?.Handlers ?? {};
    const all = SYNC_PATHS.every(
      (path) =>
        (handlers[path]?.Proxy ?? "").replace(/\/$/, "") === target(port, path),
    );
    if (all) return `https://${hostPort.replace(/:443$/, "")}`;
  }
  return null;
}

/**
 * @param {{ bin: string, port?: number | undefined, owner: () => string | null, timeoutMs?: number, shareTimeoutMs?: number, now?: () => number }} options
 * @returns {Tailnet}
 */
export function createTailnet({
  bin,
  port,
  owner,
  timeoutMs = 3000,
  shareTimeoutMs = 10_000,
  now = Date.now,
}) {
  /** @type {Map<string, { at: number, value: Promise<any> }>} */
  const cache = new Map();
  /**
   * @param {string} key
   * @param {number} ttlMs
   * @param {string[]} args
   */
  const cached = (key, ttlMs, args) => {
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const value = runJson(bin, args, timeoutMs);
    cache.set(key, { at: now(), value });
    value.then((result) => {
      if (result === null && cache.get(key)?.value === value) cache.delete(key);
    });
    return value;
  };
  const statusJson = () => cached("status", 10_000, ["status", "--json"]);
  const serveJson = () =>
    cached("serve", 10_000, ["serve", "status", "--json"]);

  /** @returns {Promise<TailnetStatus>} */
  async function status() {
    const self = await statusJson();
    const dnsName = bare(self?.Self?.DNSName);
    if (self?.BackendState !== "Running")
      return {
        state: self ? "stopped" : "unavailable",
        dnsName,
        serving: null,
        missing: SERVED_PATHS,
        sync: { url: null },
      };
    const serve = await serveJson();
    const served = servedUrl(serve, port);
    return {
      state: "running",
      dnsName,
      serving: served.url,
      missing: served.missing,
      sync: { url: syncUrl(serve, port) },
    };
  }

  return {
    async callerOf(req) {
      if (!LOOPBACK.has(req.socket?.remoteAddress ?? "")) return null;
      const ip = lastForwarded(req.headers["x-forwarded-for"]);
      if (!ip || !isTailnetAddress(ip)) return null;
      const [status, who] = await Promise.all([
        statusJson(),
        cached(`whois ${ip}`, 60_000, ["whois", "--json", ip]),
      ]);
      const self = status?.Self?.UserID;
      const node = who?.Node;
      if (self === undefined || self === null || !node) return null;
      if (node.User !== self) return null;
      if (Array.isArray(node.Tags) && node.Tags.length > 0) return null;
      if (node.Sharer) return null;
      const dnsName = bare(node.Name);
      const device =
        (typeof node.ComputedName === "string" && node.ComputedName) ||
        dnsName?.split(".")[0];
      if (!device || !dnsName) return null;
      const os = node.Hostinfo?.OS;
      return { device, os: typeof os === "string" ? os : "", dnsName };
    },
    status,
    async share() {
      const before = await status();
      if (!port || before.state !== "running" || before.sync.url) return before;
      const host = `${before.dnsName}:443`;
      const handlers = (await serveJson())?.Web?.[host]?.Handlers ?? {};
      const wanted = SYNC_PATHS.filter(
        (path) => handlers[path]?.Proxy !== target(port, path),
      );
      // Never replace what the person shares from another app.
      const conflicts = wanted.filter((path) => handlers[path]);
      if (conflicts.length > 0) return { ...before, conflicts };
      for (const path of wanted) {
        const { ok, printed } = await run(
          bin,
          [
            "serve",
            "--bg",
            "--https=443",
            `--set-path=${path}`,
            target(port, path),
          ],
          shareTimeoutMs,
        );
        if (ok) continue;
        // A tailnet without HTTPS makes the CLI print where to turn it on, and wait.
        const enableUrl = /https:\/\/login\.tailscale\.com\/\S+/.exec(printed);
        return { ...before, ...(enableUrl && { enableUrl: enableUrl[0] }) };
      }
      cache.delete("serve");
      return status();
    },
    origin: () => (port ? target(port, "") : null),
    owner,
  };
}

/** The install owner's address, read now: the claim may come after the start. */
export function installOwner() {
  try {
    const address = readInstallRecord(installDir())?.address;
    return typeof address === "string" ? address.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * @typedef {object} TailnetContext
 * @property {{ server: { port?: number | undefined } }} config
 */

/**
 * @returns {import("@powerhousedao/host-core").HostPlugin<{ transformServerOptions: (options: unknown, ctx: TailnetContext) => Promise<unknown> }>}
 */
export default () => ({
  name: "issueyard-tailnet",
  appliesTo: "switchboard",
  hooks: {
    transformServerOptions: async (options, ctx) => {
      Reflect.set(
        globalThis,
        TAILNET,
        createTailnet({
          bin: tailscaleBinary(),
          port: ctx.config.server.port,
          owner: installOwner,
        }),
      );
      return options;
    },
  },
});
