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
 */

/**
 * @typedef {object} Tailnet
 * @property {(req: { socket?: { remoteAddress?: string | undefined }, headers: Record<string, string | string[] | undefined> }) => Promise<TailnetCaller | null>} callerOf
 * @property {() => Promise<TailnetStatus>} status
 * @property {() => string | null} owner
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
 * still exits 0.
 * @param {string} bin
 * @param {string[]} args
 * @param {number} timeoutMs
 * @returns {Promise<any>}
 */
function runJson(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    try {
      execFile(
        bin,
        args,
        {
          timeout: timeoutMs,
          env: { ...process.env, SHLVL: "1" },
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
        },
        (error, stdout) => {
          if (error) return resolve(null);
          try {
            const value = JSON.parse(stdout);
            resolve(typeof value === "object" && value !== null ? value : null);
          } catch {
            resolve(null);
          }
        },
      );
    } catch {
      resolve(null);
    }
  });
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

/**
 * @param {any} config
 * @param {number | undefined} port
 */
function servedUrl(config, port) {
  const target = (/** @type {string} */ path) =>
    `http://127.0.0.1:${port}${path}`;
  for (const [hostPort, web] of Object.entries(config?.Web ?? {})) {
    const handlers = /** @type {Record<string, { Proxy?: string }>} */ (
      /** @type {any} */ (web)?.Handlers ?? {}
    );
    const proxies = (/** @type {string} */ path) =>
      (handlers[path]?.Proxy ?? "").replace(/\/$/, "") === target(path);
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
 * @param {{ bin: string, port?: number | undefined, owner: () => string | null, timeoutMs?: number, now?: () => number }} options
 * @returns {Tailnet}
 */
export function createTailnet({
  bin,
  port,
  owner,
  timeoutMs = 3000,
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
    async status() {
      const status = await statusJson();
      if (!status)
        return {
          state: "unavailable",
          dnsName: null,
          serving: null,
          missing: SERVED_PATHS,
        };
      const dnsName = bare(status.Self?.DNSName);
      if (status.BackendState !== "Running")
        return {
          state: "stopped",
          dnsName,
          serving: null,
          missing: SERVED_PATHS,
        };
      const served = servedUrl(
        await cached("serve", 10_000, ["serve", "status", "--json"]),
        port,
      );
      return {
        state: "running",
        dnsName,
        serving: served.url,
        missing: served.missing,
      };
    },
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
