/**
 * The recorded GitHub double of 16 "Shared harnesses". It answers GitHub's
 * REST API and its device-flow endpoints from state the test controls, or
 * replays a recording made against the sandbox (`./recorder.ts`). Every
 * response carries an ETag and answers a matching `If-None-Match` with a
 * `304` that costs no rate limit; the rate-limit headers are the test's to
 * set; every request lands in `log`. It is a `fetch`, so the client under
 * test needs no network, and CI never reaches github.com.
 */
import { createHash, createHmac, createVerify } from "node:crypto";

export type Clock = () => number;

export type GitHubUser = { login: string; id: number };

export type Label = { name: string; color: string; description?: string };

export type GitHubIssueState = {
  id: number;
  node_id: string;
  number: number;
  title: string;
  body: string | null;
  user: GitHubUser;
  labels: Label[];
  assignees: GitHubUser[];
  state: "open" | "closed";
  state_reason: string | null;
  comments: number;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  milestone: { title: string } | null;
  locked: boolean;
  pull?: PullState;
  /** 410 after a delete; a `301` to its new home after a transfer. */
  gone?: "deleted" | { owner: string; name: string; number: number };
};

export type PullState = {
  draft: boolean;
  merged_at: string | null;
  head: { ref: string };
  base: { ref: string };
};

export type CommentState = {
  id: number;
  node_id: string;
  githubIssueNumber: number;
  body: string;
  user: GitHubUser;
  created_at: string;
  updated_at: string;
  deleted?: boolean;
};

export type RepoState = {
  id: number;
  owner: string;
  name: string;
  private: boolean;
  has_issues: boolean;
  default_branch: string;
  issues: GitHubIssueState[];
  comments: CommentState[];
  labels: Label[];
  /** Logins that can read the repository; empty means every known user. */
  readers: string[];
  archived: boolean;
};

export type LoggedRequest = {
  method: string;
  /** Path on the API or the site, without the query. */
  path: string;
  query: Record<string, string>;
  /** The host the request went to: `api.github.com` or `github.com`. */
  host: string;
  headers: Record<string, string>;
  body: unknown;
  status: number;
  /** Who the token belongs to, when it is one the double knows. */
  login: string | null;
};

export type RateState = {
  limit: number;
  remaining: number;
  used: number;
  /** Epoch seconds. */
  reset: number;
};

export type Recording = {
  /** The time the recording started, for a replay's clock. */
  startedAt: string;
  /** What the scenario that made it needs to replay it: repository, titles. */
  meta?: Record<string, unknown>;
  exchanges: RecordedExchange[];
};

export type RecordedExchange = {
  method: string;
  /** Path with the query, minus volatile keys (`since`), keys sorted. */
  key: string;
  bodyHash: string;
  status: number;
  headers: Record<string, string>;
  body: unknown;
};

/** Query keys a replay ignores: they carry the run's own times. */
export const VOLATILE_QUERY = ["since"];

export function requestKey(path: string, query: Record<string, string>) {
  const kept = Object.entries(query)
    .filter(([key]) => !VOLATILE_QUERY.includes(key))
    .sort(([a], [b]) => a.localeCompare(b));
  const search = new URLSearchParams(kept).toString();
  return search ? `${path}?${search}` : path;
}

export function bodyHashOf(body: string | undefined | null): string {
  if (!body) return "";
  return createHash("sha256").update(body).digest("hex");
}

/** GitHub's timestamp form: seconds, `Z`. */
export function githubTime(ms: number): string {
  return new Date(Math.floor(ms / 1000) * 1000)
    .toISOString()
    .replace(".000Z", "Z");
}

type Handler = (request: {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
  login: string | null;
}) => { status: number; body?: unknown; headers?: Record<string, string> };

type DeviceCode = {
  deviceCode: string;
  userCode: string;
  approvedAs?: GitHubUser;
  denied?: boolean;
  slowDown?: boolean;
  polls: number;
};

const API_HOST = "api.github.com";
const SITE_HOST = "github.com";

export class GitHubDouble {
  readonly log: LoggedRequest[] = [];
  rate: RateState;
  readonly repos: RepoState[] = [];
  /** token → user. Tokens the double issued or the test added. */
  readonly tokens = new Map<string, GitHubUser>();
  /** Installations the `APP_USER` endpoints list, with their repositories by id. */
  readonly installations: { id: number; account: string; repoIds: number[] }[] =
    [];
  /** `gh auth status` accounts and the token `gh auth token` prints for each. */
  readonly ghAccounts: { host: string; login: string; token: string }[] = [];
  /** Answers the next refresh with this error, e.g. `bad_refresh_token`. */
  refreshError: string | null = null;
  readonly clientId = "Iv1.double";
  /** Seconds between device-flow polls GitHub asks for; tests set 0. */
  deviceInterval = 5;

  /** The team's app, set by `registerApp`: its JWTs are checked against this key. */
  private app: { id: string; publicKey: string } | undefined;
  /** Installation tokens the double minted, with their expiry on the double's clock. */
  private readonly installTokens = new Map<string, number>();
  private readonly refreshTokens = new Map<string, GitHubUser>();
  private readonly devices: DeviceCode[] = [];
  private readonly overrides: {
    method: string;
    path: RegExp;
    handler: Handler;
  }[] = [];
  private readonly replay: Map<string, RecordedExchange[]> | undefined;
  private readonly replayUsed = new Map<string, number>();
  readonly misses: string[] = [];
  private nextId = 1000;
  private readonly now: Clock;

  constructor(options: { now?: Clock; recording?: Recording } = {}) {
    this.now = options.now ?? Date.now;
    this.rate = {
      limit: 5000,
      remaining: 5000,
      used: 0,
      reset: Math.floor(this.now() / 1000) + 3600,
    };
    if (options.recording) {
      this.replay = new Map();
      for (const exchange of options.recording.exchanges) {
        const key = `${exchange.method} ${exchange.key} ${exchange.bodyHash}`;
        const list = this.replay.get(key) ?? [];
        list.push(exchange);
        this.replay.set(key, list);
      }
    }
  }

  // ---- State the test controls ----

  user(login: string, id = this.id()): { user: GitHubUser; token: string } {
    const user = { login, id };
    const token = `gho_double_${login}_${id}`;
    this.tokens.set(token, user);
    return { user, token };
  }

  addRepo(
    input: Partial<Omit<RepoState, "issues" | "comments">> & {
      owner: string;
      name: string;
    },
  ): RepoState {
    const repo: RepoState = {
      id: input.id ?? this.id(),
      owner: input.owner,
      name: input.name,
      private: input.private ?? true,
      has_issues: input.has_issues ?? true,
      default_branch: input.default_branch ?? "main",
      issues: [],
      comments: [],
      labels: input.labels ?? [],
      readers: input.readers ?? [],
      archived: input.archived ?? false,
    };
    this.repos.push(repo);
    return repo;
  }

  repo(owner: string, name: string): RepoState {
    const found = this.repos.find(
      (repo) =>
        repo.owner.toLowerCase() === owner.toLowerCase() &&
        repo.name.toLowerCase() === name.toLowerCase(),
    );
    if (!found) throw new Error(`No repository ${owner}/${name}`);
    return found;
  }

  addGitHubIssue(
    repo: RepoState,
    input: Partial<Omit<GitHubIssueState, "labels" | "assignees" | "user">> & {
      title: string;
      labels?: (string | Label)[];
      assignees?: string[];
      user?: string;
      at?: number;
    },
  ): GitHubIssueState {
    const at = githubTime(input.at ?? this.now());
    const githubIssue: GitHubIssueState = {
      id: this.id(),
      node_id: `I_${this.id()}`,
      number: this.nextNumber(repo),
      title: input.title,
      body: input.body ?? null,
      user: this.userNamed(input.user ?? "octocat"),
      labels: (input.labels ?? []).map((label) => this.labelOf(repo, label)),
      assignees: (input.assignees ?? []).map((login) => this.userNamed(login)),
      state: input.state ?? "open",
      state_reason: input.state_reason ?? null,
      comments: 0,
      created_at: input.created_at ?? at,
      updated_at: input.updated_at ?? at,
      closed_at:
        input.closed_at ??
        (input.state === "closed" ? (input.updated_at ?? at) : null),
      milestone: input.milestone ?? null,
      locked: false,
      ...(input.pull ? { pull: input.pull } : {}),
    };
    repo.issues.push(githubIssue);
    return githubIssue;
  }

  addPull(
    repo: RepoState,
    input: { title: string; head: string; body?: string; draft?: boolean },
  ): GitHubIssueState {
    return this.addGitHubIssue(repo, {
      title: input.title,
      body: input.body ?? null,
      pull: {
        draft: input.draft ?? false,
        merged_at: null,
        head: { ref: input.head },
        base: { ref: repo.default_branch },
      },
    });
  }

  /** An edit on GitHub: changes the fields and moves `updated_at`. */
  editGitHubIssue(
    repo: RepoState,
    number: number,
    patch: Partial<{
      title: string;
      body: string | null;
      labels: (string | Label)[];
      assignees: string[];
      state: "open" | "closed";
      state_reason: string | null;
      milestone: { title: string } | null;
    }>,
    at = this.now(),
  ): GitHubIssueState {
    const githubIssue = this.issue(repo, number);
    if (patch.title !== undefined) githubIssue.title = patch.title;
    if (patch.body !== undefined) githubIssue.body = patch.body;
    if (patch.labels)
      githubIssue.labels = patch.labels.map((label) =>
        this.labelOf(repo, label),
      );
    if (patch.assignees)
      githubIssue.assignees = patch.assignees.map((login) =>
        this.userNamed(login),
      );
    if (patch.state && patch.state !== githubIssue.state) {
      githubIssue.state = patch.state;
      githubIssue.closed_at = patch.state === "closed" ? githubTime(at) : null;
      githubIssue.state_reason =
        patch.state_reason ??
        (patch.state === "closed" ? "completed" : "reopened");
    } else if (patch.state_reason !== undefined)
      githubIssue.state_reason = patch.state_reason;
    if (patch.milestone !== undefined) githubIssue.milestone = patch.milestone;
    githubIssue.updated_at = githubTime(at);
    return githubIssue;
  }

  deleteGitHubIssue(repo: RepoState, number: number): void {
    this.issue(repo, number).gone = "deleted";
  }

  /** Moves the GitHub issue to `target` under a new number; the old URL answers `301`. */
  transferGitHubIssue(repo: RepoState, number: number, target: RepoState) {
    const githubIssue = this.issue(repo, number);
    const moved: GitHubIssueState = {
      ...githubIssue,
      number: this.nextNumber(target),
      updated_at: githubTime(this.now()),
    };
    delete moved.gone;
    target.issues.push(moved);
    githubIssue.gone = {
      owner: target.owner,
      name: target.name,
      number: moved.number,
    };
    return moved;
  }

  addComment(
    repo: RepoState,
    number: number,
    input: { body: string; user?: string; at?: number },
  ): CommentState {
    const at = githubTime(input.at ?? this.now());
    const comment: CommentState = {
      id: this.id(),
      node_id: `IC_${this.id()}`,
      githubIssueNumber: number,
      body: input.body,
      user: this.userNamed(input.user ?? "octocat"),
      created_at: at,
      updated_at: at,
    };
    repo.comments.push(comment);
    this.issue(repo, number).comments += 1;
    return comment;
  }

  editComment(repo: RepoState, id: number, body: string, at = this.now()) {
    const comment = repo.comments.find((item) => item.id === id)!;
    comment.body = body;
    comment.updated_at = githubTime(at);
  }

  deleteComment(repo: RepoState, id: number) {
    const comment = repo.comments.find((item) => item.id === id)!;
    comment.deleted = true;
    this.issue(repo, comment.githubIssueNumber).comments -= 1;
  }

  /** Overrides one route; the newest override wins. */
  on(method: string, path: RegExp, handler: Handler): void {
    this.overrides.unshift({ method, path, handler });
  }

  /** Registers the team's app: `/app/...` accepts only an RS256 JWT it signed. */
  registerApp(appId: string, publicKey: string): void {
    this.app = { id: appId, publicKey };
  }

  /** Adds an installation of the app, with the repositories it can read. */
  addInstallation(account: string, repos: RepoState[]): number {
    const id = this.id();
    this.installations.push({
      id,
      account,
      repoIds: repos.map((repo) => repo.id),
    });
    return id;
  }

  // ---- Device flow, as a person on github.com would act ----

  /** The person enters the code shown in the dialog and approves as `login`. */
  approveDevice(userCode: string, login: string): void {
    const code = this.devices.find((item) => item.userCode === userCode);
    if (!code) throw new Error(`No device code ${userCode}`);
    code.approvedAs = this.userNamed(login);
  }

  denyDevice(userCode: string): void {
    this.devices.find((item) => item.userCode === userCode)!.denied = true;
  }

  slowDownDevice(userCode: string): void {
    this.devices.find((item) => item.userCode === userCode)!.slowDown = true;
  }

  // ---- What the test reads back ----

  /** Requests to the REST API, optionally of one method or path pattern. */
  requests(filter: { method?: string; path?: RegExp } = {}): LoggedRequest[] {
    return this.log.filter(
      (entry) =>
        entry.host === API_HOST &&
        (!filter.method || entry.method === filter.method) &&
        (!filter.path || filter.path.test(entry.path)),
    );
  }

  /** A public address for every host, so the SSRF guard passes without DNS. */
  readonly resolveHost = async (host: string): Promise<string[]> =>
    host === "169.254.169.254" ? [host] : ["140.82.112.6"];

  /** `execFile` for `gh`: `auth token` and `auth status --json hosts`. */
  readonly exec = async (
    file: string,
    args: readonly string[],
  ): Promise<{ stdout: string; stderr: string }> => {
    if (file !== "gh") throw new Error(`${file}: not found`);
    if (args[0] === "auth" && args[1] === "token") {
      const host = args[args.indexOf("--hostname") + 1];
      const login = args[args.indexOf("--user") + 1];
      const account = this.ghAccounts.find(
        (item) => item.host === host && item.login === login,
      );
      if (!account)
        throw Object.assign(new Error("no oauth token"), { code: 1 });
      return { stdout: `${account.token}\n`, stderr: "" };
    }
    if (args[0] === "auth" && args[1] === "status") {
      const hosts: Record<string, unknown[]> = {};
      for (const account of this.ghAccounts)
        (hosts[account.host] ??= []).push({
          state: "success",
          active: true,
          host: account.host,
          login: account.login,
        });
      return { stdout: JSON.stringify({ hosts }), stderr: "" };
    }
    throw new Error(`gh ${args.join(" ")}: unsupported`);
  };

  /** Logs `gh` in as `login`; `gh auth token` then prints a token the double accepts. */
  ghLogin(login: string, host = "github.com"): string {
    const { token } = this.user(login);
    this.ghAccounts.push({ host, login, token });
    return token;
  }

  // ---- The fetch ----

  readonly fetch = async (
    input: string | URL | Request,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = new URL(
      input instanceof Request ? input.url : input.toString(),
    );
    const method = (init.method ?? "GET").toUpperCase();
    const headers = lowerHeaders(init.headers);
    const text = typeof init.body === "string" ? init.body : undefined;
    const body = text ? safeJson(text) : undefined;
    const query = Object.fromEntries(url.searchParams);
    const login = this.loginOf(headers.authorization);
    const entry: LoggedRequest = {
      method,
      path: url.pathname,
      query,
      host: url.host,
      headers: withoutAuthorization(headers),
      body,
      status: 0,
      login,
    };
    this.log.push(entry);
    const response = this.answer(url, method, headers, body, text, login);
    entry.status = response.status;
    return response;
  };

  private answer(
    url: URL,
    method: string,
    headers: Record<string, string>,
    body: unknown,
    text: string | undefined,
    login: string | null,
  ): Response {
    const query = Object.fromEntries(url.searchParams);
    if (url.host === SITE_HOST) return json(this.site(url.pathname, body), 200);
    if (url.host !== API_HOST) return json({ message: "Unknown host" }, 404);
    if (this.replay) return this.replayed(url, method, headers, text);
    for (const override of this.overrides)
      if (override.method === method && override.path.test(url.pathname)) {
        const result = override.handler({
          method,
          path: url.pathname,
          query,
          body,
          login,
        });
        return this.respond(
          result.status,
          result.body,
          headers,
          result.headers,
        );
      }
    if (url.pathname.startsWith("/app/"))
      return this.appRoute(method, url.pathname, query, headers);
    if (!login)
      return this.respond(401, { message: "Bad credentials" }, headers);
    const result = this.route(method, url.pathname, query, body, login);
    return this.respond(result.status, result.body, headers, result.headers);
  }

  private respond(
    status: number,
    body: unknown,
    request: Record<string, string>,
    extra: Record<string, string> = {},
  ): Response {
    const payload = body === undefined ? "" : JSON.stringify(body);
    const etag = `W/"${createHash("sha1").update(payload).digest("hex")}"`;
    if (
      status === 200 &&
      request["if-none-match"] &&
      request["if-none-match"] === etag
    )
      return new Response(null, {
        status: 304,
        headers: { etag, ...this.rateHeaders() },
      });
    if (this.rate.remaining > 0) {
      this.rate.remaining -= 1;
      this.rate.used += 1;
    }
    const headers: Record<string, string> = {
      "content-type": "application/json; charset=utf-8",
      ...this.rateHeaders(),
      ...extra,
    };
    if (status === 200) headers.etag = etag;
    return new Response(status === 204 || status === 304 ? null : payload, {
      status,
      headers,
    });
  }

  private rateHeaders(): Record<string, string> {
    return {
      "x-ratelimit-limit": String(this.rate.limit),
      "x-ratelimit-remaining": String(this.rate.remaining),
      "x-ratelimit-used": String(this.rate.used),
      "x-ratelimit-reset": String(this.rate.reset),
      "x-ratelimit-resource": "core",
    };
  }

  private replayed(
    url: URL,
    method: string,
    headers: Record<string, string>,
    text: string | undefined,
  ): Response {
    const key = `${method} ${requestKey(url.pathname, Object.fromEntries(url.searchParams))} ${bodyHashOf(text)}`;
    const list = this.replay!.get(key);
    if (!list?.length) {
      this.misses.push(key);
      return json({ message: "Not recorded", key }, 404);
    }
    const used = this.replayUsed.get(key) ?? 0;
    const exchange = list[Math.min(used, list.length - 1)];
    this.replayUsed.set(key, used + 1);
    const etag = exchange.headers.etag;
    if (etag && headers["if-none-match"] === etag && exchange.status === 200)
      return new Response(null, {
        status: 304,
        headers: { etag, ...this.rateHeaders() },
      });
    if (exchange.status !== 304) {
      this.rate.remaining -= 1;
      this.rate.used += 1;
    }
    return new Response(
      exchange.status === 304 || exchange.body === undefined
        ? null
        : JSON.stringify(exchange.body),
      {
        status: exchange.status,
        headers: { ...exchange.headers, ...this.rateHeaders() },
      },
    );
  }

  // ---- github.com: the device flow and token refresh ----

  private site(path: string, body: unknown): unknown {
    const input = (body ?? {}) as Record<string, string>;
    if (input.client_id !== this.clientId)
      return { error: "incorrect_client_credentials" };
    if (path === "/login/device/code") {
      const code: DeviceCode = {
        deviceCode: `dc_${this.id()}`,
        userCode: `WDJB-${String(this.id()).slice(-4)}`,
        polls: 0,
      };
      this.devices.push(code);
      return {
        device_code: code.deviceCode,
        user_code: code.userCode,
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: this.deviceInterval,
      };
    }
    if (path !== "/login/oauth/access_token") return { error: "not_found" };
    if (input.grant_type === "refresh_token") {
      const user = this.refreshTokens.get(input.refresh_token);
      if (this.refreshError || !user) {
        const error = this.refreshError ?? "bad_refresh_token";
        this.refreshError = null;
        return { error };
      }
      this.refreshTokens.delete(input.refresh_token);
      for (const [token, owner] of this.tokens)
        if (owner === user) this.tokens.delete(token);
      return this.issuePair(user);
    }
    const code = this.devices.find(
      (item) => item.deviceCode === input.device_code,
    );
    if (!code) return { error: "expired_token" };
    code.polls += 1;
    if (code.slowDown) {
      code.slowDown = false;
      return { error: "slow_down", interval: 10 };
    }
    if (code.denied) return { error: "access_denied" };
    if (!code.approvedAs) return { error: "authorization_pending" };
    this.devices.splice(this.devices.indexOf(code), 1);
    return this.issuePair(code.approvedAs);
  }

  /** A user-to-server pair, as GitHub answers a device flow or a refresh. */
  issuePair(user: GitHubUser) {
    const access = `ghu_double_${this.id()}`;
    const refresh = `ghr_double_${this.id()}`;
    this.tokens.set(access, user);
    this.refreshTokens.set(refresh, user);
    return {
      access_token: access,
      expires_in: 28_800,
      refresh_token: refresh,
      refresh_token_expires_in: 15_811_200,
      token_type: "bearer",
      scope: "",
    };
  }

  /** How many refreshes GitHub answered with a new pair. */
  refreshCount(): number {
    return this.log.filter(
      (entry) =>
        entry.host === SITE_HOST &&
        (entry.body as { grant_type?: string } | undefined)?.grant_type ===
          "refresh_token",
    ).length;
  }

  // ---- The REST API ----

  private route(
    method: string,
    path: string,
    query: Record<string, string>,
    body: unknown,
    login: string,
  ): { status: number; body?: unknown; headers?: Record<string, string> } {
    const user = this.userNamed(login);
    if (method === "GET" && path === "/user") return ok(user);
    const installed = this.installationOf(login);
    if (method === "GET" && path === "/installation/repositories") {
      if (!installed) return notFound();
      const repos = this.repos
        .filter((repo) => installed.repoIds.includes(repo.id))
        .map(repoJson);
      const page = this.page(repos, query, path);
      return {
        ...page,
        body: { total_count: repos.length, repositories: page.body },
      };
    }
    if (method === "GET" && path === "/user/repos")
      return this.page(
        this.repos.filter((repo) => this.reads(repo, login)).map(repoJson),
        query,
        path,
      );
    if (method === "GET" && path === "/user/installations")
      return ok({
        total_count: this.installations.length,
        installations: this.installations.map((item) => ({
          id: item.id,
          account: { login: item.account },
        })),
      });
    const installation = /^\/user\/installations\/(\d+)\/repositories$/.exec(
      path,
    );
    if (method === "GET" && installation) {
      const found = this.installations.find(
        (item) => item.id === Number(installation[1]),
      );
      if (!found) return notFound();
      const repos = this.repos
        .filter((repo) => found.repoIds.includes(repo.id))
        .map(repoJson);
      const page = this.page(repos, query, path);
      return {
        ...page,
        body: { total_count: repos.length, repositories: page.body },
      };
    }
    const byId = /^\/repositories\/(\d+)$/.exec(path);
    if (method === "GET" && byId) {
      const repo = this.repos.find((item) => item.id === Number(byId[1]));
      return repo && this.reads(repo, login) ? ok(repoJson(repo)) : notFound();
    }
    if (method === "GET" && path === "/search/issues") {
      const target = /repo:([^/\s]+)\/(\S+)/.exec(query.q ?? "");
      const repo = target
        ? this.repos.find(
            (item) =>
              item.owner.toLowerCase() === target[1].toLowerCase() &&
              item.name.toLowerCase() === target[2].toLowerCase(),
          )
        : undefined;
      const open = (repo?.issues ?? []).filter(
        (githubIssue) =>
          !githubIssue.gone &&
          !githubIssue.pull &&
          githubIssue.state === "open",
      );
      return ok({ total_count: open.length, items: [] });
    }
    const repoMatch = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
    if (!repoMatch) return notFound();
    const repo = this.repos.find(
      (item) =>
        item.owner.toLowerCase() === repoMatch[1].toLowerCase() &&
        item.name.toLowerCase() === repoMatch[2].toLowerCase(),
    );
    if (!repo || !this.reads(repo, login)) return notFound();
    return this.repoRoute(repo, method, repoMatch[3] ?? "", query, body, user);
  }

  private repoRoute(
    repo: RepoState,
    method: string,
    rest: string,
    query: Record<string, string>,
    body: unknown,
    user: GitHubUser,
  ): { status: number; body?: unknown; headers?: Record<string, string> } {
    const input = (body ?? {}) as Record<string, unknown>;
    const base = `/repos/${repo.owner}/${repo.name}`;
    if (method === "GET" && rest === "") return ok(repoJson(repo));
    if (rest === "/labels" && method === "GET")
      return this.page(repo.labels.map(labelJson), query, base + rest);
    if (rest === "/labels" && method === "POST") {
      const name = String(input.name);
      if (
        repo.labels.some(
          (label) => label.name.toLowerCase() === name.toLowerCase(),
        )
      )
        return { status: 422, body: { message: "Validation Failed" } };
      const label = {
        name,
        color: typeof input.color === "string" ? input.color : "ededed",
        description: input.description as string | undefined,
      };
      repo.labels.push(label);
      return { status: 201, body: labelJson(label) };
    }
    if (rest === "/issues" && method === "GET") {
      if (!repo.has_issues)
        return {
          status: 410,
          body: { message: "Issues are disabled for this repo" },
        };
      return this.page(
        this.listGitHubIssues(repo, query, false).map((githubIssue) =>
          this.githubIssueJson(repo, githubIssue),
        ),
        query,
        base + rest,
      );
    }
    if (rest === "/issues" && method === "POST") {
      const githubIssue = this.addGitHubIssue(repo, {
        title: String(input.title),
        body: (input.body as string) ?? null,
        labels: (input.labels as string[]) ?? [],
        assignees: (input.assignees as string[]) ?? [],
        user: user.login,
      });
      return { status: 201, body: this.githubIssueJson(repo, githubIssue) };
    }
    if (rest === "/pulls" && method === "GET")
      return this.page(
        this.listGitHubIssues(repo, query, true).map((githubIssue) =>
          this.pullJson(repo, githubIssue),
        ),
        query,
        base + rest,
      );
    const pull = /^\/pulls\/(\d+)$/.exec(rest);
    if (pull && method === "GET") {
      const found = repo.issues.find(
        (item) => item.number === Number(pull[1]) && item.pull,
      );
      return found ? ok(this.pullJson(repo, found)) : notFound();
    }
    if (rest === "/issues/comments" && method === "GET") {
      const since = query.since ? Date.parse(query.since) : 0;
      const comments = repo.comments
        .filter((comment) => !comment.deleted)
        .filter((comment) => Date.parse(comment.updated_at) >= since)
        .sort((a, b) => order(a.updated_at, b.updated_at, query.direction));
      return this.page(
        comments.map((c) => this.commentJson(repo, c)),
        query,
        base + rest,
      );
    }
    const comment = /^\/issues\/comments\/(\d+)$/.exec(rest);
    if (comment) {
      const found = repo.comments.find(
        (item) => item.id === Number(comment[1]) && !item.deleted,
      );
      if (!found) return notFound();
      if (method === "GET") return ok(this.commentJson(repo, found));
      if (method === "PATCH") {
        this.editComment(repo, found.id, String(input.body));
        return ok(this.commentJson(repo, found));
      }
      if (method === "DELETE") {
        this.deleteComment(repo, found.id);
        return { status: 204 };
      }
    }
    const githubIssueComments = /^\/issues\/(\d+)\/comments$/.exec(rest);
    if (githubIssueComments) {
      const number = Number(githubIssueComments[1]);
      const githubIssue = repo.issues.find((item) => item.number === number);
      if (!githubIssue) return notFound();
      if (method === "GET")
        return this.page(
          repo.comments
            .filter(
              (item) => item.githubIssueNumber === number && !item.deleted,
            )
            .map((item) => this.commentJson(repo, item)),
          query,
          base + rest,
        );
      if (method === "POST") {
        if (githubIssue.locked)
          return { status: 403, body: { message: "Issue is locked" } };
        const made = this.addComment(repo, number, {
          body: String(input.body),
          user: user.login,
        });
        return { status: 201, body: this.commentJson(repo, made) };
      }
    }
    const githubIssueMatch = /^\/issues\/(\d+)(\/[a-z]+)?$/.exec(rest);
    if (githubIssueMatch) {
      const githubIssue = repo.issues.find(
        (item) => item.number === Number(githubIssueMatch[1]),
      );
      if (!githubIssue) return notFound();
      if (githubIssueMatch[2]) return ok([]);
      if (githubIssue.gone === "deleted")
        return { status: 410, body: { message: "This issue was deleted" } };
      if (githubIssue.gone)
        return {
          status: 301,
          body: { message: "Moved Permanently" },
          headers: {
            location: `https://${API_HOST}/repos/${githubIssue.gone.owner}/${githubIssue.gone.name}/issues/${githubIssue.gone.number}`,
          },
        };
      if (method === "GET") return ok(this.githubIssueJson(repo, githubIssue));
      if (method === "PATCH") {
        if (repo.archived)
          return {
            status: 403,
            body: { message: "Repository was archived so is read-only." },
          };
        this.editGitHubIssue(repo, githubIssue.number, {
          ...(typeof input.title === "string" ? { title: input.title } : {}),
          ...(input.body !== undefined ? { body: input.body as string } : {}),
          ...(input.labels ? { labels: input.labels as string[] } : {}),
          ...(input.assignees
            ? { assignees: input.assignees as string[] }
            : {}),
          ...(input.state ? { state: input.state as "open" | "closed" } : {}),
          ...(input.state_reason !== undefined
            ? { state_reason: input.state_reason as string }
            : {}),
        });
        return ok(this.githubIssueJson(repo, githubIssue));
      }
    }
    return notFound();
  }

  /** GitHub's issue list: state, since, sort, direction; PRs included unless `pulls`. */
  private listGitHubIssues(
    repo: RepoState,
    query: Record<string, string>,
    pulls: boolean,
  ): GitHubIssueState[] {
    const state = query.state ?? "open";
    const since = query.since ? Date.parse(query.since) : 0;
    const sort = query.sort === "updated" ? "updated_at" : "created_at";
    return repo.issues
      .filter((githubIssue) => !githubIssue.gone)
      .filter((githubIssue) => (pulls ? !!githubIssue.pull : true))
      .filter((githubIssue) => state === "all" || githubIssue.state === state)
      .filter((githubIssue) => Date.parse(githubIssue.updated_at) >= since)
      .sort(
        (a, b) =>
          order(a[sort], b[sort], query.direction ?? "desc") ||
          (query.direction === "asc"
            ? a.number - b.number
            : b.number - a.number),
      );
  }

  private page(
    items: unknown[],
    query: Record<string, string>,
    path: string,
  ): { status: number; body: unknown[]; headers: Record<string, string> } {
    const size = Number(query.per_page ?? 30);
    const page = Number(query.page ?? 1);
    const body = items.slice((page - 1) * size, page * size);
    const headers: Record<string, string> = {};
    if (page * size < items.length) {
      const next = new URLSearchParams({ ...query, page: String(page + 1) });
      headers.link = `<https://${API_HOST}${path}?${next}>; rel="next"`;
    }
    return { status: 200, body, headers };
  }

  githubIssueJson(
    repo: RepoState,
    githubIssue: GitHubIssueState,
  ): Record<string, unknown> {
    const url = `https://${API_HOST}/repos/${repo.owner}/${repo.name}/issues/${githubIssue.number}`;
    return {
      url,
      repository_url: `https://${API_HOST}/repos/${repo.owner}/${repo.name}`,
      html_url: `https://github.com/${repo.owner}/${repo.name}/${githubIssue.pull ? "pull" : "issues"}/${githubIssue.number}`,
      id: githubIssue.id,
      node_id: githubIssue.node_id,
      number: githubIssue.number,
      title: githubIssue.title,
      user: githubIssue.user,
      labels: githubIssue.labels.map(labelJson),
      state: githubIssue.state,
      locked: githubIssue.locked,
      assignee: githubIssue.assignees[0] ?? null,
      assignees: githubIssue.assignees,
      milestone: githubIssue.milestone,
      comments: githubIssue.comments,
      created_at: githubIssue.created_at,
      updated_at: githubIssue.updated_at,
      closed_at: githubIssue.closed_at,
      body: githubIssue.body,
      state_reason: githubIssue.state_reason,
      ...(githubIssue.pull
        ? {
            pull_request: {
              url: url.replace("/issues/", "/pulls/"),
              merged_at: githubIssue.pull.merged_at,
            },
          }
        : {}),
    };
  }

  private pullJson(
    repo: RepoState,
    githubIssue: GitHubIssueState,
  ): Record<string, unknown> {
    return {
      ...this.githubIssueJson(repo, githubIssue),
      html_url: `https://github.com/${repo.owner}/${repo.name}/pull/${githubIssue.number}`,
      draft: githubIssue.pull!.draft,
      merged_at: githubIssue.pull!.merged_at,
      head: githubIssue.pull!.head,
      base: {
        ...githubIssue.pull!.base,
        repo: { default_branch: repo.default_branch },
      },
    };
  }

  private commentJson(repo: RepoState, comment: CommentState) {
    return {
      id: comment.id,
      node_id: comment.node_id,
      html_url: `https://github.com/${repo.owner}/${repo.name}/issues/${comment.githubIssueNumber}#issuecomment-${comment.id}`,
      issue_url: `https://${API_HOST}/repos/${repo.owner}/${repo.name}/issues/${comment.githubIssueNumber}`,
      user: comment.user,
      created_at: comment.created_at,
      updated_at: comment.updated_at,
      body: comment.body,
    };
  }

  private issue(repo: RepoState, number: number): GitHubIssueState {
    const githubIssue = repo.issues.find((item) => item.number === number);
    if (!githubIssue) throw new Error(`No issue #${number}`);
    return githubIssue;
  }

  private nextNumber(repo: RepoState): number {
    return (
      repo.issues.reduce(
        (max, githubIssue) => Math.max(max, githubIssue.number),
        0,
      ) + 1
    );
  }

  private labelOf(repo: RepoState, label: string | Label): Label {
    const name = typeof label === "string" ? label : label.name;
    const known = repo.labels.find(
      (item) => item.name.toLowerCase() === name.toLowerCase(),
    );
    if (known) return known;
    const made = typeof label === "string" ? { name, color: "ededed" } : label;
    repo.labels.push(made);
    return made;
  }

  private userNamed(login: string): GitHubUser {
    for (const user of this.tokens.values())
      if (user.login === login) return user;
    return { login, id: idOfLogin(login) };
  }

  private reads(repo: RepoState, login: string): boolean {
    const installation = this.installationOf(login);
    if (installation) return installation.repoIds.includes(repo.id);
    return repo.readers.length === 0 || repo.readers.includes(login);
  }

  private installationOf(login: string) {
    const id = /^app-(\d+)\[bot\]$/.exec(login)?.[1];
    return id
      ? this.installations.find((item) => item.id === Number(id))
      : undefined;
  }

  private loginOf(authorization: string | undefined): string | null {
    const token = authorization?.replace(/^(Bearer|token)\s+/i, "");
    if (!token) return null;
    const expiresAt = this.installTokens.get(token);
    if (expiresAt != null && expiresAt <= this.now()) return null;
    return this.tokens.get(token)?.login ?? null;
  }

  /** GitHub checks an app JWT: RS256, `iss` the app, `exp` at most ten minutes ahead. */
  private appJwtValid(authorization: string | undefined): boolean {
    const jwt = authorization?.replace(/^Bearer\s+/i, "");
    const parts = jwt?.split(".");
    if (!this.app || parts?.length !== 3) return false;
    try {
      const claims = JSON.parse(
        Buffer.from(parts[1], "base64url").toString("utf8"),
      ) as { iss?: string; iat?: number; exp?: number };
      const header = JSON.parse(
        Buffer.from(parts[0], "base64url").toString("utf8"),
      ) as { alg?: string };
      const now = this.now() / 1000;
      return (
        header.alg === "RS256" &&
        claims.iss === this.app.id &&
        typeof claims.exp === "number" &&
        claims.exp > now &&
        claims.exp - now <= 600 &&
        (claims.iat ?? now) <= now &&
        createVerify("RSA-SHA256")
          .update(`${parts[0]}.${parts[1]}`)
          .verify(this.app.publicKey, Buffer.from(parts[2], "base64url"))
      );
    } catch {
      return false;
    }
  }

  private appRoute(
    method: string,
    path: string,
    query: Record<string, string>,
    headers: Record<string, string>,
  ): Response {
    if (!this.appJwtValid(headers.authorization))
      return this.respond(
        401,
        { message: "A JSON web token could not be decoded" },
        headers,
      );
    if (method === "GET" && path === "/app/installations") {
      const page = this.page(
        this.installations.map((item) => ({
          id: item.id,
          account: { login: item.account },
        })),
        query,
        path,
      );
      return this.respond(200, page.body, headers, page.headers);
    }
    const mint = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path);
    const found =
      mint && this.installations.find((item) => item.id === Number(mint[1]));
    if (method !== "POST" || !found)
      return this.respond(404, { message: "Not Found" }, headers);
    const token = `ghs_double_${found.id}_${this.id()}`;
    const expiresAt = this.now() + 3_600_000;
    this.installTokens.set(token, expiresAt);
    this.tokens.set(token, { login: `app-${found.id}[bot]`, id: found.id });
    return this.respond(
      201,
      { token, expires_at: githubTime(expiresAt), permissions: {} },
      headers,
    );
  }

  private id(): number {
    return (this.nextId += 1);
  }
}

/** How many installation tokens the double minted: `POST /app/installations/:id/access_tokens`. */
export function mintedTokens(double: GitHubDouble): number {
  return double.requests({ method: "POST", path: /\/access_tokens$/ }).length;
}

/**
 * A webhook delivery as GitHub sends it: the event and delivery headers,
 * and `x-hub-signature-256` over the exact body bytes (08 "Webhooks").
 */
export function signedDelivery(
  secret: string,
  event: string,
  payload: unknown,
  deliveryId: string,
): { headers: Record<string, string>; body: string } {
  const body = JSON.stringify(payload);
  return {
    body,
    headers: {
      "content-type": "application/json",
      "x-github-event": event,
      "x-github-delivery": deliveryId,
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    },
  };
}

/**
 * Points the github-sync processor of an in-process Switchboard at the
 * double: its client takes `fetch`, the host check `resolveHost`, and the
 * GitHub CLI source `exec` from this hook (processors/github-sync/factory.ts).
 */
export const GITHUB_DOUBLE_HOOK = Symbol.for("ticket-landia.github-double");

export function installGitHubDouble(double: GitHubDouble): () => void {
  const scope = globalThis as Record<symbol, unknown>;
  scope[GITHUB_DOUBLE_HOOK] = {
    fetch: double.fetch,
    exec: double.exec,
    resolveHost: double.resolveHost,
    clientId: double.clientId,
  };
  return () => {
    delete scope[GITHUB_DOUBLE_HOOK];
  };
}

function idOfLogin(login: string): number {
  return parseInt(
    createHash("sha1").update(login).digest("hex").slice(0, 7),
    16,
  );
}

function repoJson(repo: RepoState) {
  return {
    id: repo.id,
    node_id: `R_${repo.id}`,
    name: repo.name,
    full_name: `${repo.owner}/${repo.name}`,
    owner: { login: repo.owner },
    private: repo.private,
    has_issues: repo.has_issues,
    archived: repo.archived,
    default_branch: repo.default_branch,
    html_url: `https://github.com/${repo.owner}/${repo.name}`,
  };
}

function labelJson(label: Label) {
  return {
    name: label.name,
    color: label.color,
    description: label.description ?? null,
  };
}

function order(a: string, b: string, direction = "desc"): number {
  const diff = Date.parse(a) - Date.parse(b);
  return direction === "asc" ? diff : -diff;
}

function ok(body: unknown) {
  return { status: 200, body };
}

function notFound() {
  return { status: 404, body: { message: "Not Found" } };
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function lowerHeaders(
  headers: HeadersInit | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(headers).forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function withoutAuthorization(headers: Record<string, string>) {
  const { authorization: _, ...rest } = headers;
  return rest;
}
