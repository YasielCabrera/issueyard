import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { allowedHosts } from "./config.js";
import { GitHubError } from "./errors.js";

export type HostResolver = (host: string) => Promise<string[]>;

const cache = new Map<string, Promise<void>>();

export const defaultResolver: HostResolver = async (host) =>
  (await lookup(host, { all: true })).map((entry) => entry.address);

/** Drops the one-time resolution cache. Tests use it between cases. */
export function clearHostCache(): void {
  cache.clear();
}

/**
 * `host` is `github.com` unless `ISSUEYARD_GITHUB_HOSTS` lists it, and
 * a private or link-local address is refused (14 §7). Resolved once.
 */
export function assertPublicHost(
  host: string,
  resolve: HostResolver = defaultResolver,
): Promise<void> {
  const name = host.trim().toLowerCase();
  const cached = cache.get(name);
  if (cached) return cached;
  const pending = checkHost(name, resolve);
  cache.set(name, pending);
  pending.catch(() => cache.delete(name));
  return pending;
}

async function checkHost(name: string, resolve: HostResolver): Promise<void> {
  if (!name || /[/@\s]/.test(name))
    throw new GitHubError(
      "HOST_NOT_ALLOWED",
      "That GitHub host isn't allowed.",
    );
  if (!allowedHosts().includes(name))
    throw new GitHubError(
      "HOST_NOT_ALLOWED",
      "That GitHub host isn't allowed.",
    );
  const addresses = isIP(name) ? [name] : await resolve(name);
  if (addresses.length === 0 || addresses.some(isPrivateAddress))
    throw new GitHubError(
      "HOST_NOT_ALLOWED",
      "That GitHub host isn't allowed.",
    );
}

export function apiBase(host: string): string {
  const name = host.toLowerCase();
  if (name === "github.com") return "https://api.github.com";
  if (name.endsWith(".ghe.com")) return `https://api.${name}`;
  return `https://${name}/api/v3`;
}

export function siteBase(host: string): string {
  return `https://${host.toLowerCase()}`;
}

/** A redirect is followed only when its host equals the request's host. */
export function sameHost(next: string, current: string): boolean {
  try {
    return (
      new URL(next).host.toLowerCase() === new URL(current).host.toLowerCase()
    );
  } catch {
    return false;
  }
}

export function isPrivateAddress(address: string): boolean {
  const mapped = address.toLowerCase().startsWith("::ffff:")
    ? address.slice(7)
    : address;
  if (mapped === "::" || mapped === "::1") return true;
  const v4 = mapped.split(".").map((part) => Number(part));
  if (v4.length === 4 && v4.every((part) => part >= 0 && part <= 255)) {
    const [a, b] = v4;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  const head = mapped.toLowerCase();
  return (
    head.startsWith("fc") ||
    head.startsWith("fd") ||
    head.startsWith("fe8") ||
    head.startsWith("fe9") ||
    head.startsWith("fea") ||
    head.startsWith("feb")
  );
}
