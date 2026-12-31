import type { Kysely } from "kysely";
import { systemClock, type Clock } from "../shared/index.js";
import {
  ABUSE_STOP_MS,
  BACKGROUND_REMAINING,
  GITHUB_API_VERSION,
  INTERACTIVE_REMAINING,
  SECONDARY_MAX_MS,
  SECONDARY_WAIT_MS,
  WRITE_GAP_MS,
} from "./config.js";
import { GitHubError } from "./errors.js";
import {
  apiBase,
  assertPublicHost,
  siteBase,
  type HostResolver,
} from "./hosts.js";
import { logGitHub } from "./log.js";
import type { GithubSyncDB } from "./schema.js";

export type GitHubAuthKind =
  | "APP_USER"
  | "GH_CLI"
  | "PERSONAL_TOKEN"
  | "APP_INSTALLATION";

/**
 * One source per `GitHubAuthKind` (08 "Token sources"). It answers a token
 * and hears about a `401`. Nothing outside a source sees which kind it is.
 */
export interface TokenSource {
  /** The `secretRef` the token belongs to; rate limits and serial requests follow it. */
  readonly ref: string;
  readonly kind: GitHubAuthKind;
  readonly host: string;
  token(): Promise<string>;
  /** GitHub answered 401. True when a different token is ready to retry once. */
  unauthorized(): Promise<boolean>;
}

/**
 * Background reads stop at 1,000 remaining requests (500 on an installation
 * token); interactive work (pushes, publishing, Refresh, the dialogs) runs
 * down to 100 (08 "Rate limits and backoff").
 */
export type GitHubBudget = "background" | "interactive";

export type GitHubCall = {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Path on the API, beginning with `/`. */
  path: string;
  /** Keys with `undefined` are dropped. */
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  budget?: GitHubBudget;
  /** Sent as `If-None-Match`. */
  etag?: string | null;
};

export type GitHubResponse<T> = {
  status: number;
  body: T;
  etag: string | null;
  notModified: boolean;
  /** The `Location` of a 301, for the caller to check with `sameHost`. */
  location: string | null;
  /** The next page from the `Link` header, when there is one. */
  nextPage: number | null;
};

export type RateSnapshot = {
  remaining: number | null;
  resetAt: Date | null;
  /** Every request on the token waits: a primary or secondary limit was hit. */
  pausedUntil: Date | null;
  /** The token kept hitting limits; it stops for an hour. */
  stoppedUntil: Date | null;
};

/** Where the rate-limit state per token lives: the `rate_limit_budget` table in production. */
export interface RateLimitStore {
  read(ref: string): Promise<RateSnapshot | undefined>;
  write(ref: string, snapshot: RateSnapshot): Promise<void>;
}

export function memoryRateLimits(): RateLimitStore {
  const rows = new Map<string, RateSnapshot>();
  return {
    async read(ref) {
      return rows.get(ref);
    },
    async write(ref, snapshot) {
      rows.set(ref, { ...snapshot });
    },
  };
}

export function tableRateLimits(db: Kysely<GithubSyncDB>): RateLimitStore {
  return {
    async read(ref) {
      const row = await db
        .selectFrom("rate_limit_budget")
        .selectAll()
        .where("secret_ref", "=", ref)
        .executeTakeFirst();
      if (!row) return undefined;
      return {
        remaining: row.remaining,
        resetAt: dateOf(row.reset_at),
        pausedUntil: dateOf(row.paused_until),
        stoppedUntil: dateOf(row.stopped_until),
      };
    },
    async write(ref, snapshot) {
      const values = {
        remaining: snapshot.remaining,
        reset_at: snapshot.resetAt,
        paused_until: snapshot.pausedUntil,
        stopped_until: snapshot.stoppedUntil,
      };
      await db
        .insertInto("rate_limit_budget")
        .values({ secret_ref: ref, ...values })
        .onConflict((conflict) =>
          conflict.column("secret_ref").doUpdateSet(values),
        )
        .execute();
    },
  };
}

/** A rate limit stopped the call before it was sent. */
export class RateLimited extends GitHubError {
  readonly until: Date;
  constructor(until: Date) {
    super("RATE_LIMITED", `GitHub is paused until ${until.toISOString()}.`);
    this.until = until;
  }
}

/** The token was refused and no other token is available: Reconnect needed. */
export class Unauthorized extends GitHubError {
  constructor() {
    super("RECONNECT_NEEDED", "Reconnect needed.");
  }
}

export type GitHubClientOptions = {
  clock?: Clock;
  fetch?: typeof fetch;
  resolveHost?: HostResolver;
  rates?: RateLimitStore;
  timeoutMs?: number;
};

/** One request in flight per token, across every client in this process. */
const tails = new Map<string, Promise<unknown>>();
const lastWriteAt = new Map<string, number>();
/** The next secondary wait per token, doubling to 15 min, and how many in a row. */
const secondary = new Map<string, { waitMs: number; streak: number }>();

/** Forgets the per-token queues and backoff. Tests call it between cases. */
export function resetClientState(): void {
  tails.clear();
  lastWriteAt.clear();
  secondary.clear();
}

/**
 * The one GitHub client (08 "Token sources"). Polling, pushes, publishing
 * and the picker routes take a client and never branch on the kind. It
 * checks the host (14 §7), never follows a redirect itself, pins the API
 * version, keeps requests per token serial, keeps writes a second apart,
 * and tracks the token's rate limit. A token never reaches a log.
 */
export class GitHubClient {
  readonly source: TokenSource;
  private readonly clock: Clock;
  private readonly fetch: typeof fetch;
  private readonly resolveHost: HostResolver | undefined;
  private readonly rates: RateLimitStore;
  private readonly timeoutMs: number;

  constructor(source: TokenSource, options: GitHubClientOptions = {}) {
    this.source = source;
    this.clock = options.clock ?? systemClock;
    this.fetch = options.fetch ?? globalThis.fetch;
    this.resolveHost = options.resolveHost;
    this.rates = options.rates ?? memoryRateLimits();
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  get<T>(
    path: string,
    query?: GitHubCall["query"],
    options: { etag?: string | null; budget?: GitHubBudget } = {},
  ): Promise<GitHubResponse<T>> {
    return this.request<T>({ method: "GET", path, query, ...options });
  }

  /** Writes are interactive: they keep going until 100 requests remain. */
  post<T>(path: string, body?: unknown) {
    return this.request<T>({
      method: "POST",
      path,
      body,
      budget: "interactive",
    });
  }

  patch<T>(path: string, body?: unknown) {
    return this.request<T>({
      method: "PATCH",
      path,
      body,
      budget: "interactive",
    });
  }

  delete<T>(path: string) {
    return this.request<T>({
      method: "DELETE",
      path,
      budget: "interactive",
    });
  }

  request<T>(call: GitHubCall): Promise<GitHubResponse<T>> {
    return this.serial(() => this.perform<T>(call));
  }

  /** The token's rate state, for the status route and the schedule. */
  async snapshot(): Promise<RateSnapshot> {
    return (
      (await this.rates.read(this.source.ref)) ?? {
        remaining: null,
        resetAt: null,
        pausedUntil: null,
        stoppedUntil: null,
      }
    );
  }

  /** When a call of this budget could next be sent, or null when now. */
  async blockedUntil(budget: GitHubBudget): Promise<Date | null> {
    const until = blockedUntil(
      await this.snapshot(),
      budget,
      this.clock.nowMs(),
      this.source.kind,
    );
    return until == null ? null : new Date(until);
  }

  private serial<T>(job: () => Promise<T>): Promise<T> {
    const ref = this.source.ref;
    const previous = tails.get(ref) ?? Promise.resolve();
    const run = previous.then(job, job);
    tails.set(
      ref,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private async perform<T>(call: GitHubCall): Promise<GitHubResponse<T>> {
    await assertPublicHost(this.source.host, this.resolveHost);
    const budget = call.budget ?? "background";
    const blocked = await this.blockedUntil(budget);
    if (blocked) throw new RateLimited(blocked);
    const write = call.method !== "GET";
    if (write) await this.writeGap();
    const url = this.url(call);
    let response = await this.send(url, call, await this.source.token());
    if (response.status === 401) {
      if (!(await this.source.unauthorized())) throw new Unauthorized();
      response = await this.send(url, call, await this.source.token());
      if (response.status === 401) {
        await this.source.unauthorized();
        throw new Unauthorized();
      }
    }
    if (write) lastWriteAt.set(this.source.ref, this.clock.nowMs());
    await this.account(response);
    return read<T>(response);
  }

  private async send(
    url: string,
    call: GitHubCall,
    token: string,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": GITHUB_API_VERSION,
      "user-agent": "issueyard",
    };
    if (call.etag) headers["if-none-match"] = call.etag;
    if (call.body !== undefined) headers["content-type"] = "application/json";
    const started = this.clock.nowMs();
    const response = await this.raw(url, {
      method: call.method,
      headers,
      body: call.body === undefined ? undefined : JSON.stringify(call.body),
    });
    logGitHub("request", {
      method: call.method,
      path: new URL(url).pathname,
      status: response.status,
      durationMs: this.clock.nowMs() - started,
    });
    return response;
  }

  /**
   * Device flow and token refresh post a form to the site host, not the API
   * (`/login/device/code`, `/login/oauth/access_token`). They carry no token.
   */
  async oauth<T>(path: string, body: Record<string, string>): Promise<T> {
    await assertPublicHost(this.source.host, this.resolveHost);
    const response = await this.raw(`${siteBase(this.source.host)}${path}`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "user-agent": "issueyard",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok)
      throw new GitHubError(
        "GITHUB_UNAVAILABLE",
        `GitHub answered ${response.status}.`,
      );
    return (await response.json()) as T;
  }

  private url(call: GitHubCall): string {
    if (
      !call.path.startsWith("/") ||
      call.path.startsWith("//") ||
      call.path.includes("..")
    )
      throw new GitHubError("INVALID_INPUT", "That GitHub path isn't allowed.");
    const url = new URL(apiBase(this.source.host) + call.path);
    for (const [key, value] of Object.entries(call.query ?? {}))
      if (value !== undefined) url.searchParams.set(key, String(value));
    return url.toString();
  }

  /**
   * Redirects are never followed here: a `301` comes back with its
   * `Location`, which the caller requests only after `sameHost` (14 §7).
   */
  private async raw(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const cancel = this.clock.after(this.timeoutMs, () => controller.abort());
    try {
      return await this.fetch(url, {
        ...init,
        redirect: "manual",
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof GitHubError) throw error;
      throw new GitHubError("GITHUB_UNAVAILABLE", "GitHub can't be reached.");
    } finally {
      cancel();
    }
  }

  private async writeGap(): Promise<void> {
    const last = lastWriteAt.get(this.source.ref);
    if (last == null) return;
    const wait = last + WRITE_GAP_MS - this.clock.nowMs();
    if (wait <= 0) return;
    await new Promise<void>((resolve) => this.clock.after(wait, resolve));
  }

  private async account(response: Response): Promise<void> {
    const ref = this.source.ref;
    const snap = await this.snapshot();
    const now = this.clock.nowMs();
    const remaining = numberHeader(response, "x-ratelimit-remaining");
    const reset = numberHeader(response, "x-ratelimit-reset");
    const next: RateSnapshot = {
      ...snap,
      remaining: remaining ?? snap.remaining,
      resetAt: reset == null ? snap.resetAt : new Date(reset * 1000),
    };
    if (next.pausedUntil && next.pausedUntil.getTime() <= now)
      next.pausedUntil = null;
    const limited = response.status === 403 || response.status === 429;
    const retryAfter = retryAfterMs(response, now);
    if (limited && remaining === 0 && next.resetAt) {
      next.pausedUntil = next.resetAt;
    } else if (
      response.status === 429 ||
      (response.status === 403 && retryAfter != null)
    ) {
      const state = secondary.get(ref) ?? {
        waitMs: SECONDARY_WAIT_MS,
        streak: 0,
      };
      const wait = retryAfter ?? state.waitMs;
      next.pausedUntil = new Date(now + wait);
      const streak = state.streak + 1;
      secondary.set(ref, {
        waitMs: Math.min(state.waitMs * 2, SECONDARY_MAX_MS),
        streak,
      });
      if (streak >= 5) next.stoppedUntil = new Date(now + ABUSE_STOP_MS);
      logGitHub("rate_limited", { secondary: true, waitMs: wait }, "warn");
    } else if (response.status < 400) {
      secondary.delete(ref);
    }
    await this.rates.write(ref, next);
  }
}

function blockedUntil(
  snap: RateSnapshot,
  budget: GitHubBudget,
  now: number,
  kind: GitHubAuthKind,
): number | null {
  const future = (date: Date | null) =>
    date && date.getTime() > now ? date.getTime() : null;
  const hard = future(snap.stoppedUntil) ?? future(snap.pausedUntil);
  if (hard) return hard;
  const reset = future(snap.resetAt);
  if (snap.remaining == null || reset == null) return null;
  const floor =
    budget === "interactive"
      ? INTERACTIVE_REMAINING
      : kind === "APP_INSTALLATION"
        ? 500
        : BACKGROUND_REMAINING;
  return snap.remaining < floor ? reset : null;
}

async function read<T>(response: Response): Promise<GitHubResponse<T>> {
  const common = {
    status: response.status,
    etag: response.headers.get("etag"),
    location: response.headers.get("location"),
    nextPage: nextPage(response.headers.get("link")),
  };
  if (response.status === 304)
    return { ...common, body: undefined as T, notModified: true };
  const text = await response.text();
  let body: unknown = undefined;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { ...common, body: body as T, notModified: false };
}

/** The account `GET /user` names, or null when GitHub doesn't identify it. */
export async function githubUser(
  client: GitHubClient,
): Promise<{ login: string; id: number } | null> {
  const { status, body } = await client.get<{ login?: string; id?: number }>(
    "/user",
    undefined,
    { budget: "interactive" },
  );
  if (status !== 200 || !body?.login || body.id == null) return null;
  return { login: body.login, id: body.id };
}

function nextPage(link: string | null): number | null {
  if (!link) return null;
  for (const part of link.split(",")) {
    const match = /<([^>]+)>\s*;\s*rel="next"/.exec(part);
    if (!match) continue;
    const page = new URL(match[1]).searchParams.get("page");
    return page ? Number(page) : null;
  }
  return null;
}

function retryAfterMs(response: Response, now: number): number | null {
  const raw = response.headers.get("retry-after");
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

function numberHeader(response: Response, name: string): number | null {
  const raw = response.headers.get(name);
  if (raw == null || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function dateOf(value: Date | string | null): Date | null {
  return value == null ? null : new Date(value);
}
