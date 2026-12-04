import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import { systemClock, type Clock } from "../shared/index.js";
import { GRANT_TTL_MS } from "./config.js";
import { encryptToken } from "./crypto.js";
import { GitHubError } from "./errors.js";
import { assertPublicHost, type HostResolver } from "./hosts.js";
import type { GithubSyncDB } from "./schema.js";

export type StoredSecret = {
  secret_ref: string;
  owner_address: string;
  host: string;
  kind: string;
  account_login: string;
  github_user_id: number | null;
  access_token: string | null;
  access_token_expires_at: Date | null;
  refresh_token: string | null;
  refresh_token_expires_at: Date | null;
};

export type Grant = {
  grant_id: string;
  caller_address: string;
  secret_ref: string;
  host: string;
  kind: string;
  account_login: string;
  github_user_id: number | null;
  expires_at: Date;
  spent_at: Date | null;
};

export type NewSecret = {
  ownerAddress: string;
  host: string;
  kind: string;
  accountLogin: string;
  githubUserId: number | null;
  accessToken?: string | null;
  accessTokenExpiresAt?: Date | null;
  refreshToken?: string | null;
  refreshTokenExpiresAt?: Date | null;
  /** `gh-cli:` and `env:` refs are the secret's identity. Otherwise a new id. */
  secretRef?: string;
};

/**
 * The token store and its grants (08 "Grants"). Tokens are encrypted before
 * they reach a column. A grant lasts ten minutes and is spent once.
 */
export class TokenStore {
  readonly db: Kysely<GithubSyncDB>;
  private readonly clock: Clock;
  private readonly resolveHost?: HostResolver;

  constructor(
    db: Kysely<GithubSyncDB>,
    clock: Clock = systemClock,
    resolveHost?: HostResolver,
  ) {
    this.db = db;
    this.clock = clock;
    this.resolveHost = resolveHost;
  }

  async putSecret(input: NewSecret): Promise<StoredSecret> {
    await assertPublicHost(input.host, this.resolveHost);
    if (input.secretRef?.startsWith("env:")) {
      const name = input.secretRef.slice(4);
      if (name !== "GH_TOKEN" && name !== "GITHUB_TOKEN")
        throw new GitHubError(
          "ENV_NOT_ALLOWED",
          "That environment variable can't be used as a GitHub token.",
        );
    }
    const secret_ref = input.secretRef ?? randomUUID();
    const row = {
      secret_ref,
      owner_address: input.ownerAddress.toLowerCase(),
      host: input.host.toLowerCase(),
      kind: input.kind,
      account_login: input.accountLogin,
      github_user_id: input.githubUserId,
      access_token: input.accessToken ? encryptToken(input.accessToken) : null,
      access_token_expires_at: input.accessTokenExpiresAt ?? null,
      refresh_token: input.refreshToken
        ? encryptToken(input.refreshToken)
        : null,
      refresh_token_expires_at: input.refreshTokenExpiresAt ?? null,
      refreshing_at: null,
    };
    await this.db
      .insertInto("github_secrets")
      .values(row)
      .onConflict((conflict) =>
        conflict.column("secret_ref").doUpdateSet({
          account_login: row.account_login,
          github_user_id: row.github_user_id,
          access_token: row.access_token,
          access_token_expires_at: row.access_token_expires_at,
          refresh_token: row.refresh_token,
          refresh_token_expires_at: row.refresh_token_expires_at,
        }),
      )
      .execute();
    return row;
  }

  getSecret(ref: string): Promise<StoredSecret | undefined> {
    return this.db
      .selectFrom("github_secrets")
      .select([
        "secret_ref",
        "owner_address",
        "host",
        "kind",
        "account_login",
        "github_user_id",
        "access_token",
        "access_token_expires_at",
        "refresh_token",
        "refresh_token_expires_at",
      ])
      .where("secret_ref", "=", ref)
      .executeTakeFirst();
  }

  async updateTokens(
    ref: string,
    tokens: {
      accessToken: string;
      accessTokenExpiresAt: Date;
      refreshToken: string;
      refreshTokenExpiresAt: Date;
    },
  ): Promise<void> {
    await this.db
      .updateTable("github_secrets")
      .set({
        access_token: encryptToken(tokens.accessToken),
        access_token_expires_at: tokens.accessTokenExpiresAt,
        refresh_token: encryptToken(tokens.refreshToken),
        refresh_token_expires_at: tokens.refreshTokenExpiresAt,
        refreshing_at: null,
      })
      .where("secret_ref", "=", ref)
      .execute();
  }

  async deleteSecret(ref: string): Promise<void> {
    await this.db
      .deleteFrom("github_secrets")
      .where("secret_ref", "=", ref)
      .execute();
  }

  listSecrets(owner: string): Promise<StoredSecret[]> {
    return this.db
      .selectFrom("github_secrets")
      .select([
        "secret_ref",
        "owner_address",
        "host",
        "kind",
        "account_login",
        "github_user_id",
        "access_token",
        "access_token_expires_at",
        "refresh_token",
        "refresh_token_expires_at",
      ])
      .where("owner_address", "=", owner.toLowerCase())
      .execute();
  }

  async createGrant(input: {
    callerAddress: string;
    secretRef: string;
    host: string;
    kind: string;
    accountLogin: string;
    githubUserId: number | null;
  }): Promise<Grant> {
    await assertPublicHost(input.host, this.resolveHost);
    const grant: Grant = {
      grant_id: randomUUID(),
      caller_address: input.callerAddress.toLowerCase(),
      secret_ref: input.secretRef,
      host: input.host.toLowerCase(),
      kind: input.kind,
      account_login: input.accountLogin,
      github_user_id: input.githubUserId,
      expires_at: new Date(this.clock.nowMs() + GRANT_TTL_MS),
      spent_at: null,
    };
    await this.db.insertInto("github_grants").values(grant).execute();
    return grant;
  }

  /** The grant, when the caller may spend it now; it isn't spent yet. */
  async peekGrant(grantId: string, caller: string): Promise<Grant> {
    const grant = await this.db
      .selectFrom("github_grants")
      .selectAll()
      .where("grant_id", "=", grantId)
      .executeTakeFirst();
    if (
      !grant ||
      grant.caller_address !== caller.toLowerCase() ||
      grant.spent_at ||
      new Date(grant.expires_at).getTime() <= this.clock.nowMs()
    )
      throw new GitHubError(
        "GRANT_NOT_FOUND",
        "The GitHub sign-in didn't finish. Try again.",
      );
    return grant;
  }

  /**
   * Spends a grant the caller completed. Unknown, expired, spent, or
   * another caller's grant is `GRANT_NOT_FOUND` (08).
   */
  async spendGrant(grantId: string, caller: string): Promise<Grant> {
    const grant = await this.db
      .selectFrom("github_grants")
      .selectAll()
      .where("grant_id", "=", grantId)
      .executeTakeFirst();
    if (
      !grant ||
      grant.caller_address !== caller.toLowerCase() ||
      grant.spent_at ||
      new Date(grant.expires_at).getTime() <= this.clock.nowMs()
    )
      throw new GitHubError(
        "GRANT_NOT_FOUND",
        "The GitHub sign-in didn't finish. Try again.",
      );
    const spent = await this.db
      .updateTable("github_grants")
      .set({ spent_at: this.clock.now() })
      .where("grant_id", "=", grantId)
      .where("spent_at", "is", null)
      .returningAll()
      .executeTakeFirst();
    if (!spent)
      throw new GitHubError(
        "GRANT_NOT_FOUND",
        "The GitHub sign-in didn't finish. Try again.",
      );
    return spent;
  }
}
