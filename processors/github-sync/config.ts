import { readFileSync } from "node:fs";
import { join } from "node:path";

/** `GH_TOKEN` and `GITHUB_TOKEN` are the only `env:` names (14 §7). */
const ENV_TOKENS = ["GH_TOKEN", "GITHUB_TOKEN"] as const;
export type EnvTokenName = (typeof ENV_TOKENS)[number];

export const GITHUB_API_VERSION = "2026-03-10";
export const GRANT_TTL_MS = 10 * 60_000;
export const ACCESS_TOKEN_TTL_MS = 8 * 60 * 60_000;
export const REFRESH_TOKEN_TTL_MS = 182 * 24 * 60 * 60_000;
export const REFRESH_LEAD_MS = 5 * 60_000;
export const GH_CLI_REREAD_MS = 5 * 60_000;
export const DEVICE_CODE_TTL_MS = 15 * 60_000;
export const POLL_ACTIVE_MS = 60_000;
export const POLL_IDLE_MS = 5 * 60_000;
export const ACTIVE_WINDOW_MS = 5 * 60_000;
export const VANISH_INTERVAL_MS = 6 * 60 * 60_000;
export const WATERMARK_OVERLAP_MS = 5 * 60_000;
export const MAX_PAGES = 10;
export const BACKGROUND_REMAINING = 1000;
export const INTERACTIVE_REMAINING = 100;
export const WRITE_GAP_MS = 1000;
export const LOCK_TTL_MS = 90_000;
export const INSTALLATIONS_CACHE_MS = 60_000;
export const ERROR_BACKOFF_MS = [
  60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000,
];
export const COMMENT_IMPORT_LIMIT = 1000;
export const VANISHED_READS = 50;
export const SECONDARY_WAIT_MS = 60_000;
export const SECONDARY_MAX_MS = 15 * 60_000;
export const ABUSE_STOP_MS = 60 * 60_000;

export function appClientId(): string {
  return (
    process.env.TICKET_LANDIA_GITHUB_CLIENT_ID || githubConfig().appClientId
  );
}

export function appSlug(): string {
  return process.env.TICKET_LANDIA_GITHUB_APP_SLUG || githubConfig().appSlug;
}

function githubConfig(): { appClientId: string; appSlug: string } {
  try {
    const parsed = JSON.parse(
      readFileSync(join(process.cwd(), "powerhouse.config.json"), "utf8"),
    ) as { github?: { appClientId?: string; appSlug?: string } };
    return {
      appClientId: parsed.github?.appClientId ?? "",
      appSlug: parsed.github?.appSlug ?? "",
    };
  } catch {
    return { appClientId: "", appSlug: "" };
  }
}

/**
 * `gh-cli:` and `env:` secret references, and the local-accounts route,
 * exist only on a desktop (14 §7). The desktop bootstrap sets the signal.
 */
export function isDesktop(): boolean {
  return process.env.TICKET_LANDIA_DESKTOP === "1";
}

export function tokenKey(): Buffer | undefined {
  const raw = process.env.TICKET_LANDIA_TOKEN_KEY;
  if (!raw) return undefined;
  const key = Buffer.from(raw, "base64");
  return key.length === 32 ? key : undefined;
}

export function allowedHosts(): string[] {
  const raw = process.env.TICKET_LANDIA_GITHUB_HOSTS;
  if (!raw?.trim()) return ["github.com"];
  return raw
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

export function isEnvTokenName(name: string): name is EnvTokenName {
  return (ENV_TOKENS as readonly string[]).includes(name);
}

/** The allowlisted variable's value. Never the value of any other name. */
export function readEnvToken(name: string): string | undefined {
  if (name === "GH_TOKEN") return process.env.GH_TOKEN;
  if (name === "GITHUB_TOKEN") return process.env.GITHUB_TOKEN;
  return undefined;
}
