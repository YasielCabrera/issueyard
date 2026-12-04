import { randomUUID } from "node:crypto";
import type { Clock } from "../shared/index.js";
import { DEVICE_CODE_TTL_MS } from "./config.js";
import { GitHubError } from "./errors.js";
import type { TokenSources } from "./sources.js";

type Attempt = {
  attemptId: string;
  caller: string;
  host: string;
  deviceCode: string;
  expiresAtMs: number;
  intervalMs: number;
  nextPollAt: number;
  status: "pending" | "denied" | "expired" | "done";
  grantId?: string;
  accountLogin?: string;
  polling?: Promise<void>;
};

type CodeAnswer = {
  device_code?: string;
  user_code?: string;
  verification_uri?: string;
  expires_in?: number;
  interval?: number;
  error?: string;
};

type TokenAnswer = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  error?: string;
};

export type DeviceStart = {
  attemptId: string;
  userCode: string;
  verificationUri: string;
  expiresAt: string;
  interval: number;
};

export type DevicePoll = {
  status: Attempt["status"];
  grantId?: string;
  accountLogin?: string;
};

/**
 * The device flow of 08 "Authentication", steps 1 to 4. The Switchboard
 * polls GitHub at the attempt's interval while the dialog polls the
 * attempt; starting again cancels the caller's earlier attempt. On success
 * it stores the pair under a new `secretRef` owned by the caller and makes
 * a grant. The token never leaves the Switchboard.
 */
export class DeviceFlow {
  private readonly attempts = new Map<string, Attempt>();

  private readonly sources: TokenSources;

  private readonly clientId: () => string;

  private readonly clock: Clock;

  constructor(sources: TokenSources, clientId: () => string, clock: Clock) {
    this.sources = sources;

    this.clientId = clientId;

    this.clock = clock;
  }

  async start(caller: string, host: string): Promise<DeviceStart> {
    const clientId = this.clientId();
    if (!clientId || host !== "github.com")
      throw new GitHubError(
        "INVALID_INPUT",
        "Sign in with GitHub isn't set up on this Switchboard.",
      );
    for (const [id, attempt] of this.attempts)
      if (attempt.caller === caller) this.attempts.delete(id);
    const code = await this.sources
      .siteClient(host)
      .oauth<CodeAnswer>("/login/device/code", { client_id: clientId });
    if (!code.device_code || !code.user_code)
      throw new GitHubError(
        "GITHUB_UNAVAILABLE",
        code.error === "device_flow_disabled"
          ? "Device flow is disabled for this GitHub App."
          : "GitHub didn't start a sign-in.",
      );
    const now = this.clock.nowMs();
    const attempt: Attempt = {
      attemptId: randomUUID(),
      caller,
      host,
      deviceCode: code.device_code,
      expiresAtMs:
        now + (code.expires_in ? code.expires_in * 1000 : DEVICE_CODE_TTL_MS),
      intervalMs: (code.interval ?? 5) * 1000,
      nextPollAt: now + (code.interval ?? 5) * 1000,
      status: "pending",
    };
    this.attempts.set(attempt.attemptId, attempt);
    return {
      attemptId: attempt.attemptId,
      userCode: code.user_code,
      verificationUri: code.verification_uri ?? `https://${host}/login/device`,
      expiresAt: new Date(attempt.expiresAtMs).toISOString(),
      interval: attempt.intervalMs / 1000,
    };
  }

  /** The dialog's poll. Unknown, or another caller's, attempt is NOT_FOUND. */
  async poll(attemptId: string, caller: string): Promise<DevicePoll> {
    const attempt = this.attempts.get(attemptId);
    if (!attempt || attempt.caller !== caller)
      throw new GitHubError("NOT_FOUND", "That sign-in attempt doesn't exist.");
    if (attempt.status === "pending") {
      if (this.clock.nowMs() > attempt.expiresAtMs) attempt.status = "expired";
      else if (this.clock.nowMs() >= attempt.nextPollAt) {
        attempt.polling ??= this.step(attempt).finally(() => {
          attempt.polling = undefined;
        });
        await attempt.polling;
      }
    }
    return {
      status: attempt.status,
      grantId: attempt.grantId,
      accountLogin: attempt.accountLogin,
    };
  }

  private async step(attempt: Attempt): Promise<void> {
    const answer = await this.sources
      .siteClient(attempt.host)
      .oauth<TokenAnswer>("/login/oauth/access_token", {
        client_id: this.clientId(),
        device_code: attempt.deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      });
    const now = this.clock.nowMs();
    if (answer.error === "authorization_pending") {
      attempt.nextPollAt = now + attempt.intervalMs;
      return;
    }
    if (answer.error === "slow_down") {
      attempt.intervalMs += 5_000;
      attempt.nextPollAt = now + attempt.intervalMs;
      return;
    }
    if (answer.error === "access_denied") {
      attempt.status = "denied";
      return;
    }
    if (!answer.access_token || !answer.refresh_token) {
      attempt.status = "expired";
      return;
    }
    const user = await this.sources
      .clientForToken(attempt.host, answer.access_token)
      .get<{ login?: string; id?: number }>("/user", undefined, {
        budget: "interactive",
      });
    if (user.status !== 200 || !user.body?.login || user.body.id == null)
      throw new GitHubError(
        "GITHUB_UNAVAILABLE",
        "GitHub didn't identify the account.",
      );
    const store = this.sources.store;
    const secret = await store.putSecret({
      ownerAddress: attempt.caller,
      host: attempt.host,
      kind: "APP_USER",
      accountLogin: user.body.login,
      githubUserId: user.body.id,
      accessToken: answer.access_token,
      accessTokenExpiresAt: new Date(
        now + (answer.expires_in ?? 8 * 3600) * 1000,
      ),
      refreshToken: answer.refresh_token,
      refreshTokenExpiresAt: new Date(
        now + (answer.refresh_token_expires_in ?? 182 * 86400) * 1000,
      ),
    });
    const grant = await store.createGrant({
      callerAddress: attempt.caller,
      secretRef: secret.secret_ref,
      host: attempt.host,
      kind: "APP_USER",
      accountLogin: user.body.login,
      githubUserId: user.body.id,
    });
    attempt.status = "done";
    attempt.grantId = grant.grant_id;
    attempt.accountLogin = user.body.login;
  }
}
