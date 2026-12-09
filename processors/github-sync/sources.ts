import { execFile } from "node:child_process";
import { systemClock, type Clock } from "../shared/index.js";
import {
  GH_CLI_REREAD_MS,
  REFRESH_LEAD_MS,
  appCredentials,
  isEnvTokenName,
  readEnvToken,
} from "./config.js";
import {
  AppInstallationSource,
  appClient,
  installationRef,
  type AppCredentials,
} from "./app.js";
import {
  GitHubClient,
  Unauthorized,
  type GitHubAuthKind,
  type GitHubClientOptions,
  type TokenSource,
} from "./client.js";
import { decryptToken } from "./crypto.js";
import { GitHubError } from "./errors.js";
import { logGitHub } from "./log.js";
import type { StoredSecret, TokenStore } from "./store.js";

/** `execFile` with an argument array: no shell ever sees an argument (14 §7). */
export type ExecFile = (
  file: string,
  args: readonly string[],
) => Promise<{ stdout: string; stderr: string }>;

export const execFileText: ExecFile = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      { timeout: 10_000, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`${file} failed`, { cause: error }));
        else resolve({ stdout, stderr });
      },
    );
  });

type OAuthAnswer = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  error?: string;
};

export type SourceOptions = {
  clock?: Clock;
  exec?: ExecFile;
  /** `github.appClientId`, read when a refresh needs it. */
  clientId?: () => string;
  /** The team's own app; the environment's by default. */
  app?: () => AppCredentials | undefined;
  http?: GitHubClientOptions;
};

/**
 * The token sources of this Switchboard, one per `secretRef`, so that an
 * `APP_USER` refresh is single-flight per secret whoever asks (08 "Tokens
 * and refresh"). A source that learns its token is gone deletes the secret:
 * every connection that names it then reads "Reconnect needed".
 */
export class TokenSources {
  private readonly sources = new Map<string, TokenSource>();
  private readonly installationSources = new Map<
    string,
    AppInstallationSource
  >();
  private readonly clock: Clock;
  private readonly exec: ExecFile;
  private readonly clientId: () => string;
  private readonly app: () => AppCredentials | undefined;
  readonly http: GitHubClientOptions;

  readonly store: TokenStore;

  constructor(store: TokenStore, options: SourceOptions = {}) {
    this.store = store;
    this.clock = options.clock ?? systemClock;
    this.exec = options.exec ?? execFileText;
    this.clientId = options.clientId ?? (() => "");
    this.app = options.app ?? appCredentials;
    this.http = { clock: this.clock, ...options.http };
  }

  /** The source of a stored secret; `RECONNECT_NEEDED` when the store has none. */
  async source(ref: string): Promise<TokenSource> {
    const row = await this.store.getSecret(ref);
    if (!row) {
      this.sources.delete(ref);
      throw new Unauthorized();
    }
    const known = this.sources.get(ref);
    if (known) return known;
    const made = this.make(row);
    this.sources.set(ref, made);
    return made;
  }

  async client(ref: string): Promise<GitHubClient> {
    return new GitHubClient(await this.source(ref), this.http);
  }

  /** A client for a token not yet stored, such as a pasted one being checked. */
  clientForToken(host: string, token: string): GitHubClient {
    return new GitHubClient(
      {
        ref: `unchecked:${host}`,
        kind: "PERSONAL_TOKEN",
        host,
        token: () => Promise.resolve(token),
        unauthorized: () => Promise.resolve(false),
      },
      this.http,
    );
  }

  /** A client that authenticates as the team's app, for `/app/...` paths. */
  appClient(host: string): GitHubClient {
    return appClient(host, this.app, this.clock, this.http);
  }

  /** A client for an installation's token before any secret names it, for the installation list. Its token is cached across calls. */
  installationClient(installationId: number, host: string): GitHubClient {
    const key = `${host}#${installationId}`;
    let source = this.installationSources.get(key);
    if (!source) {
      source = new AppInstallationSource(
        installationRef(installationId),
        host,
        () => this.appClient(host),
        this.clock,
        () => Promise.resolve(),
      );
      this.installationSources.set(key, source);
    }
    return new GitHubClient(source, this.http);
  }

  /** A client that only posts to the site host (device flow); it holds no token. */
  siteClient(host: string): GitHubClient {
    return new GitHubClient(
      {
        ref: `site:${host}`,
        kind: "APP_USER",
        host,
        token: () => Promise.reject(new Unauthorized()),
        unauthorized: () => Promise.resolve(false),
      },
      this.http,
    );
  }

  /** `gh auth token` for one account, for the grant route's check. */
  ghToken(host: string, login: string): Promise<string> {
    return ghToken(this.exec, host, login);
  }

  ghAccounts(): Promise<{ host: string; login: string }[]> {
    return ghAccounts(this.exec);
  }

  forget(ref: string): void {
    this.sources.delete(ref);
  }

  private async lost(ref: string): Promise<void> {
    this.sources.delete(ref);
    await this.store.deleteSecret(ref);
    logGitHub("reconnect_needed", {}, "warn");
  }

  private make(row: StoredSecret): TokenSource {
    const kind = row.kind as GitHubAuthKind;
    const lost = () => this.lost(row.secret_ref);
    if (kind === "GH_CLI")
      return new GhCliSource(
        row.secret_ref,
        row.host,
        row.account_login,
        this.exec,
        this.clock,
        lost,
      );
    if (kind === "APP_USER")
      return new AppUserSource(
        row.secret_ref,
        row.host,
        this.store,
        () => this.siteClient(row.host),
        this.clientId,
        this.clock,
        lost,
      );
    if (kind === "APP_INSTALLATION")
      return new AppInstallationSource(
        row.secret_ref,
        row.host,
        () => this.appClient(row.host),
        this.clock,
        lost,
      );
    return new PersonalTokenSource(row.secret_ref, row.host, this.store, lost);
  }
}

/**
 * A device-flow user token. Refresh is single-flight, the new pair is
 * written before it is used, and if that write fails the pair stays in
 * memory, because the old one no longer works (08 "Tokens and refresh").
 */
class AppUserSource implements TokenSource {
  readonly kind = "APP_USER" as const;
  private flight: Promise<string> | undefined;
  private memory:
    | { access: string; expiresAt: number; refresh: string }
    | undefined;

  readonly ref: string;

  readonly host: string;

  private readonly store: TokenStore;

  private readonly site: () => GitHubClient;

  private readonly clientId: () => string;

  private readonly clock: Clock;

  private readonly lost: () => Promise<void>;

  constructor(
    ref: string,
    host: string,
    store: TokenStore,
    site: () => GitHubClient,
    clientId: () => string,
    clock: Clock,
    lost: () => Promise<void>,
  ) {
    this.ref = ref;

    this.host = host;

    this.store = store;

    this.site = site;

    this.clientId = clientId;

    this.clock = clock;

    this.lost = lost;
  }

  token(): Promise<string> {
    return this.once(false);
  }

  async unauthorized(): Promise<boolean> {
    try {
      await this.once(true);
      return true;
    } catch {
      return false;
    }
  }

  private once(force: boolean): Promise<string> {
    this.flight ??= this.load(force).finally(() => {
      this.flight = undefined;
    });
    return this.flight;
  }

  private async load(force: boolean): Promise<string> {
    const pair = this.memory ?? (await this.stored());
    if (!force && pair.expiresAt - this.clock.nowMs() > REFRESH_LEAD_MS)
      return pair.access;
    return this.refresh(pair.refresh);
  }

  private async stored() {
    const row = await this.store.getSecret(this.ref);
    const access = row?.access_token && readableToken(row.access_token);
    const refresh = row?.refresh_token && readableToken(row.refresh_token);
    if (!access || !refresh) {
      await this.lost();
      throw new Unauthorized();
    }
    return {
      access,
      expiresAt: row.access_token_expires_at?.getTime() ?? 0,
      refresh,
    };
  }

  private async refresh(refreshToken: string): Promise<string> {
    const answer = await this.site().oauth<OAuthAnswer>(
      "/login/oauth/access_token",
      {
        client_id: this.clientId(),
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      },
    );
    if (!answer.access_token || !answer.refresh_token) {
      // bad_refresh_token, incorrect_client_credentials, or no pair at all:
      // the token can't be used again.
      this.memory = undefined;
      await this.lost();
      throw new Unauthorized();
    }
    const now = this.clock.nowMs();
    const pair = {
      access: answer.access_token,
      expiresAt: now + (answer.expires_in ?? 8 * 3600) * 1000,
      refresh: answer.refresh_token,
    };
    this.memory = pair;
    try {
      await this.store.updateTokens(this.ref, {
        accessToken: pair.access,
        accessTokenExpiresAt: new Date(pair.expiresAt),
        refreshToken: pair.refresh,
        refreshTokenExpiresAt: new Date(
          now + (answer.refresh_token_expires_in ?? 182 * 86400) * 1000,
        ),
      });
      this.memory = undefined;
    } catch {
      logGitHub("token_store_write_failed", {}, "error");
    }
    return pair.access;
  }
}

/** `gh auth token`, re-read every five minutes and after a 401 (08 "Connection kinds"). */
class GhCliSource implements TokenSource {
  readonly kind = "GH_CLI" as const;
  private cached: { token: string; at: number } | undefined;

  readonly ref: string;

  readonly host: string;

  private readonly login: string;

  private readonly exec: ExecFile;

  private readonly clock: Clock;

  private readonly lost: () => Promise<void>;

  constructor(
    ref: string,
    host: string,
    login: string,
    exec: ExecFile,
    clock: Clock,
    lost: () => Promise<void>,
  ) {
    this.ref = ref;

    this.host = host;

    this.login = login;

    this.exec = exec;

    this.clock = clock;

    this.lost = lost;
  }

  async token(): Promise<string> {
    if (this.cached && this.clock.nowMs() - this.cached.at < GH_CLI_REREAD_MS)
      return this.cached.token;
    try {
      const token = await ghToken(this.exec, this.host, this.login);
      this.cached = { token, at: this.clock.nowMs() };
      return token;
    } catch {
      await this.lost();
      throw new Unauthorized();
    }
  }

  async unauthorized(): Promise<boolean> {
    const previous = this.cached?.token;
    this.cached = undefined;
    const next = await this.token().catch(() => undefined);
    if (next && next !== previous) return true;
    await this.lost();
    return false;
  }
}

/** A stored pasted token, or an allowlisted environment variable. Never refreshed. */
class PersonalTokenSource implements TokenSource {
  readonly kind = "PERSONAL_TOKEN" as const;

  readonly ref: string;

  readonly host: string;

  private readonly store: TokenStore;

  private readonly lost: () => Promise<void>;

  constructor(
    ref: string,
    host: string,
    store: TokenStore,
    lost: () => Promise<void>,
  ) {
    this.ref = ref;

    this.host = host;

    this.store = store;

    this.lost = lost;
  }

  async token(): Promise<string> {
    if (this.ref.startsWith("env:")) {
      const name = this.ref.slice(4);
      const value = isEnvTokenName(name) ? readEnvToken(name) : undefined;
      if (value) return value;
      await this.lost();
      throw new Unauthorized();
    }
    const row = await this.store.getSecret(this.ref);
    if (!row?.access_token) throw new Unauthorized();
    const token = readableToken(row.access_token);
    if (token) return token;
    await this.lost();
    throw new Unauthorized();
  }

  async unauthorized(): Promise<boolean> {
    await this.lost();
    return false;
  }
}

async function ghToken(
  exec: ExecFile,
  host: string,
  login: string,
): Promise<string> {
  const { stdout } = await exec("gh", [
    "auth",
    "token",
    "--hostname",
    host,
    "--user",
    login,
  ]);
  const token = stdout.trim();
  if (!token || /\s/.test(token))
    throw new GitHubError("RECONNECT_NEEDED", "GitHub CLI is not logged in.");
  return token;
}

/**
 * The accounts `gh` is logged in to, from `gh auth status --json hosts`,
 * which prints no token. Older `gh` without `--json` prints the same facts
 * as text. No `gh` on `PATH` answers none.
 */
export async function ghAccounts(
  exec: ExecFile,
): Promise<{ host: string; login: string }[]> {
  try {
    const { stdout } = await exec("gh", ["auth", "status", "--json", "hosts"]);
    const parsed = JSON.parse(stdout) as {
      hosts?: Record<string, { state?: string; login?: string }[]>;
    };
    return Object.entries(parsed.hosts ?? {}).flatMap(([host, accounts]) =>
      accounts
        .filter((account) => account.state === "success" && account.login)
        .map((account) => ({
          host: host.toLowerCase(),
          login: account.login!,
        })),
    );
  } catch (error) {
    const output = ((error as { cause?: unknown }).cause ?? error) as {
      stdout?: string;
      stderr?: string;
    };
    const text = `${output.stdout ?? ""}\n${output.stderr ?? ""}`;
    return [...text.matchAll(/Logged in to (\S+) account (\S+)/g)].map(
      (match) => ({ host: match[1].toLowerCase(), login: match[2] }),
    );
  }
}

/**
 * The token, or null when the store's key can't read it: a data folder
 * restored from a backup gets a new key (15 "Desktop backup"), and its
 * tokens then count as lost, like a refused refresh.
 */
function readableToken(stored: string): string | null {
  try {
    return decryptToken(stored);
  } catch {
    return null;
  }
}
