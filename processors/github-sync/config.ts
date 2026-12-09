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
/** The deep check re-lists tracked open GitHub issues' comments at most once a day, one request a second. */
export const COMMENTS_DEEP_MS = 24 * 60 * 60_000;
export const COMMENTS_DEEP_GAP_MS = 1_000;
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
/** 08 "Push queue": a push is due 10 s after the last change, 2 s across the closed line, at most 60 s after the first. */
export const PUSH_DEBOUNCE_MS = 10_000;
export const PUSH_CLOSE_MS = 2_000;
export const PUSH_MAX_WAIT_MS = 60_000;
export const COMMENT_DELAY_MS = 2_000;
export const COMMENT_EDIT_MS = 10_000;
/** 08 "Publishing native tickets": 30 s without edits, at most 2 min after the request. */
export const PUBLISH_QUIET_MS = 30_000;
export const PUBLISH_MAX_WAIT_MS = 2 * 60_000;
/** 08 "Push queue" failures: 30 s, 2 min, 8 min, 30 min, then hourly for 24 h. */
export const PUSH_RETRY_MS = [30_000, 120_000, 480_000, 1_800_000];
export const PUSH_RETRY_HOURLY_FOR_MS = 24 * 60 * 60_000;
export const LABEL_CACHE_MS = 10 * 60_000;
/** 08 "Webhooks": a repository with a delivery in the last 24 h is polled every 10 min. */
export const POLL_WEBHOOK_MS = 10 * 60_000;
export const WEBHOOK_HEALTHY_MS = 24 * 60 * 60_000;
export const WEBHOOK_DEBOUNCE_MS = 2_000;
/** GitHub accepts an app JWT for at most ten minutes. */
export const APP_JWT_TTL_MS = 9 * 60_000;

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

/** The hosted Connect's public origin; unset on a desktop, where attachment stand-ins carry no link (08 "Body rendering"). */
export function connectUrl(): string | null {
  return process.env.TICKET_LANDIA_CONNECT_URL?.trim() || null;
}

/** The team's own GitHub App (08 "Hosted Switchboards"); none on a desktop or an unconfigured home. */
export function appCredentials():
  | { appId: string; privateKey: string }
  | undefined {
  const appId = process.env.TICKET_LANDIA_GITHUB_APP_ID?.trim();
  const privateKey = process.env.TICKET_LANDIA_GITHUB_PRIVATE_KEY?.replaceAll(
    "\\n",
    "\n",
  ).trim();
  return appId && privateKey ? { appId, privateKey } : undefined;
}

export function webhookSecret(): string | undefined {
  return process.env.TICKET_LANDIA_GITHUB_WEBHOOK_SECRET?.trim() || undefined;
}
