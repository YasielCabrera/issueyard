/**
 * The team's own GitHub App on a hosted Switchboard (08 "Hosted
 * Switchboards"): an RS256 app JWT signed with the private key from the
 * environment, exchanged for a one-hour installation token. The key never
 * leaves this process.
 */
import { createSign } from "node:crypto";
import type { Clock } from "../shared/index.js";
import { APP_JWT_TTL_MS, REFRESH_LEAD_MS, appCredentials } from "./config.js";
import {
  GitHubClient,
  Unauthorized,
  type GitHubClientOptions,
  type TokenSource,
} from "./client.js";
import { GitHubError } from "./errors.js";

/** `secretRef` of an installation's secret; the id after the colon is GitHub's. */
export const INSTALLATION_REF = "app-installation:";

export const installationRef = (installationId: number) =>
  `${INSTALLATION_REF}${installationId}`;

export function installationIdOf(secretRef: string): number | undefined {
  if (!secretRef.startsWith(INSTALLATION_REF)) return undefined;
  const id = Number(secretRef.slice(INSTALLATION_REF.length));
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

export type AppCredentials = { appId: string; privateKey: string };

const b64url = (value: string | Buffer) =>
  Buffer.from(value).toString("base64url");

/** An app JWT valid for nine minutes, backdated a minute against clock drift. */
export function signAppJwt(credentials: AppCredentials, nowMs: number): string {
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(
    JSON.stringify({
      iat: Math.floor(nowMs / 1000) - 60,
      exp: Math.floor((nowMs + APP_JWT_TTL_MS) / 1000),
      iss: credentials.appId,
    }),
  )}`;
  const signature = createSign("RSA-SHA256")
    .update(unsigned)
    .sign(credentials.privateKey);
  return `${unsigned}.${b64url(signature)}`;
}

/** A client that authenticates as the app itself, for `/app/...` paths only. */
export function appClient(
  host: string,
  credentials: () => AppCredentials | undefined,
  clock: Clock,
  http: GitHubClientOptions,
): GitHubClient {
  return new GitHubClient(
    {
      ref: `app-jwt:${host}`,
      kind: "APP_INSTALLATION",
      host,
      token: () => {
        const found = credentials();
        if (!found)
          throw new GitHubError(
            "INVALID_INPUT",
            "This Switchboard has no GitHub App.",
          );
        try {
          return Promise.resolve(signAppJwt(found, clock.nowMs()));
        } catch {
          throw new GitHubError(
            "INVALID_INPUT",
            "The GitHub App's private key can't sign.",
          );
        }
      },
      unauthorized: () => Promise.resolve(false),
    },
    http,
  );
}

type Minted = { token: string; expiresAt: number };

/**
 * `APP_INSTALLATION` (08 "Token sources"): mints an installation token
 * through the app client, keeps it in memory until five minutes before it
 * expires, and answers a `401` with one fresh token. An installation that
 * GitHub no longer knows, or an app that can't sign, makes the secret lost.
 */
export class AppInstallationSource implements TokenSource {
  readonly kind = "APP_INSTALLATION" as const;
  private cached: Minted | undefined;
  private flight: Promise<string> | undefined;

  readonly ref: string;

  readonly host: string;

  private readonly installationId: number;

  private readonly app: () => GitHubClient;

  private readonly clock: Clock;

  private readonly lost: () => Promise<void>;

  constructor(
    ref: string,
    host: string,
    app: () => GitHubClient,
    clock: Clock,
    lost: () => Promise<void>,
  ) {
    this.ref = ref;
    this.host = host;
    this.installationId = installationIdOf(ref) ?? 0;
    this.app = app;
    this.clock = clock;
    this.lost = lost;
  }

  token(): Promise<string> {
    const held = this.cached;
    if (held && held.expiresAt - this.clock.nowMs() > REFRESH_LEAD_MS)
      return Promise.resolve(held.token);
    return this.mint();
  }

  async unauthorized(): Promise<boolean> {
    const previous = this.cached?.token;
    this.cached = undefined;
    try {
      return (await this.mint()) !== previous;
    } catch {
      return false;
    }
  }

  private mint(): Promise<string> {
    this.flight ??= this.exchange().finally(() => {
      this.flight = undefined;
    });
    return this.flight;
  }

  private async exchange(): Promise<string> {
    const response = await this.app().post<{
      token?: string;
      expires_at?: string;
    }>(`/app/installations/${this.installationId}/access_tokens`);
    if (
      response.status !== 201 ||
      !response.body?.token ||
      !response.body.expires_at
    ) {
      if (response.status === 404 || response.status === 401) {
        await this.lost();
        throw new Unauthorized();
      }
      throw new GitHubError(
        "GITHUB_UNAVAILABLE",
        `GitHub answered ${response.status}.`,
      );
    }
    this.cached = {
      token: response.body.token,
      expiresAt: Date.parse(response.body.expires_at),
    };
    return this.cached.token;
  }
}

export type AppInstallation = {
  installationId: number;
  accountLogin: string;
};

/** The installations of the team's app, from `GET /app/installations`, all pages. */
export async function listInstallations(
  client: GitHubClient,
): Promise<AppInstallation[]> {
  const out: AppInstallation[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const response = await client
      .get<{ id: number; account?: { login?: string } | null }[]>(
        "/app/installations",
        { per_page: 100, page },
        { budget: "interactive" },
      )
      .catch((error: unknown) => {
        if (error instanceof Unauthorized)
          throw new GitHubError(
            "INVALID_INPUT",
            "GitHub didn't accept the app's credentials.",
          );
        throw error;
      });
    if (response.status !== 200)
      throw new GitHubError(
        "GITHUB_UNAVAILABLE",
        `GitHub answered ${response.status}.`,
      );
    for (const item of response.body)
      out.push({
        installationId: item.id,
        accountLogin: item.account?.login ?? "",
      });
    if (!response.nextPage) break;
  }
  return out;
}
