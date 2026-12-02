import { consoleLogin, type Renown } from "@renown/sdk/node";
import { chmodSync, existsSync } from "node:fs";
import path from "node:path";
import { installDir, installOwner } from "./bootstrap-claim.js";
import { keepVerified } from "./kept-credentials.js";
import { desktopCredentialKeep } from "./renown-read-model.js";

/** The key the bootstrap plugin publishes the Switchboard's Renown instance under (hosts/desktop/plugins/bootstrap.js). */
const HOST_RENOWN = Symbol.for("ticket-landia.host-renown");

/** The Switchboard's own Renown instance, or undefined off a desktop or when its identity failed to load. */
export function hostRenown(): Renown | undefined {
  return Reflect.get(globalThis, HOST_RENOWN) as Renown | undefined;
}

export type UnfinishedReason = "timed-out" | "wrong-address" | "failed";

export type HostKeyStatus =
  /** The host key may sign as the owner. */
  | { state: "delegated"; did: string; address: string; expiresAt?: string }
  /** Waiting for the owner to approve the key at `approveUrl`. */
  | { state: "pending"; did: string; approveUrl: string }
  /** No delegation and no approval under way. */
  | { state: "none"; did: string }
  /** The last approval ended without a delegation to the owner. */
  | {
      state: "unfinished";
      did: string;
      reason: UnfinishedReason;
      /** The address Renown named, for `wrong-address`. */
      address?: string;
      message?: string;
    };

type Attempt = { approveUrl: string; abort: AbortController };
type Unfinished = Extract<HostKeyStatus, { state: "unfinished" }>;

export type DelegationDeps = {
  /** How long an approval may take; the SDK's default, 5 minutes, when unset. */
  timeoutMs?: number;
  now: () => Date;
  /** Runs after Renown's credential is stored, to restrict the file it is stored in. */
  onDelegated: () => void;
  log: (event: string, fields: Record<string, unknown>) => void;
};

/**
 * Delegates the Switchboard's host key to the install's owner, the way `ph
 * login` delegates the CLI's key: `consoleLogin` from `@renown/sdk` opens a
 * Renown console session for the key, polls it until the owner approves with
 * their wallet, and logs the Switchboard's Renown instance in. That instance
 * stores the credential in `${userData}/.ph/.renown.json`, and its signer
 * signs as the owner from then on, without a restart.
 */
export class HostKeyDelegation {
  readonly #renown: Renown;
  readonly #deps: DelegationDeps;
  #attempt: Attempt | undefined;
  #unfinished: Unfinished | undefined;

  constructor(renown: Renown, deps: DelegationDeps) {
    this.#renown = renown;
    this.#deps = deps;
  }

  status(owner: string): HostKeyStatus {
    const did = this.#renown.did;
    const delegated = this.#delegatedTo(owner);
    if (delegated) {
      return delegated;
    }
    if (this.#attempt) {
      return { state: "pending", did, approveUrl: this.#attempt.approveUrl };
    }
    return this.#unfinished ?? { state: "none", did };
  }

  /**
   * Starts an approval unless the key is delegated or one is under way.
   * `restart` drops the one under way, for an approval the owner abandoned.
   */
  start(owner: string, restart: boolean): HostKeyStatus {
    if (this.#delegatedTo(owner)) {
      return this.status(owner);
    }
    if (this.#attempt && !restart) {
      return this.status(owner);
    }
    this.#attempt?.abort.abort(new Error("restarted"));
    this.#unfinished = undefined;

    const abort = new AbortController();
    let approveUrl = "";
    const login = consoleLogin(this.#renown, {
      renownUrl: this.#renown.baseUrl,
      open: () => undefined,
      onLoginUrl: (url) => (approveUrl = url),
      signal: abort.signal,
      ...(this.#deps.timeoutMs === undefined
        ? {}
        : { timeoutMs: this.#deps.timeoutMs }),
    });
    const attempt = { approveUrl, abort };
    this.#attempt = attempt;
    this.#deps.log("host_key_approval_started", { did: this.#renown.did });
    void login.then(
      (user) => this.#settle(attempt, owner, user.address),
      (error: unknown) => {
        this.#fail(attempt, error);
      },
    );
    return this.status(owner);
  }

  async #settle(attempt: Attempt, owner: string, address: string) {
    // A replaced session can still complete: an abort stops its polling,
    // not a login already under way. Its outcome counts all the same.
    const current = this.#attempt === attempt;
    if (address.toLowerCase() !== owner) {
      // Approved with another wallet: the key must not sign as that
      // address, so the login is undone at once.
      await this.#renown.logout();
      if (current) {
        this.#attempt = undefined;
        this.#unfinished = {
          state: "unfinished",
          did: this.#renown.did,
          reason: "wrong-address",
          address: address.toLowerCase(),
        };
      }
      this.#deps.log("host_key_wrong_address", { address });
      return;
    }
    this.#attempt?.abort.abort(new Error("delegated"));
    this.#attempt = undefined;
    this.#deps.onDelegated();
    this.#deps.log("host_key_delegated", { did: this.#renown.did, address });
  }

  #fail(attempt: Attempt, error: unknown) {
    if (this.#attempt !== attempt) {
      return;
    }
    this.#attempt = undefined;
    const message = error instanceof Error ? error.message : String(error);
    this.#unfinished = {
      state: "unfinished",
      did: this.#renown.did,
      reason: message === "Authentication timed out." ? "timed-out" : "failed",
      message,
    };
    this.#deps.log("host_key_unfinished", { reason: this.#unfinished.reason });
  }

  #delegatedTo(owner: string): HostKeyStatus | undefined {
    const user = this.#renown.user;
    const credential = user?.credential;
    if (!user || !credential || user.address.toLowerCase() !== owner) {
      return;
    }
    if (credential.credentialSubject.id !== this.#renown.did) {
      return;
    }
    const expiresAt = credential.expirationDate;
    if (expiresAt && Date.parse(expiresAt) <= this.#deps.now().getTime()) {
      return;
    }
    return {
      state: "delegated",
      did: this.#renown.did,
      address: user.address.toLowerCase(),
      ...(expiresAt ? { expiresAt } : {}),
    };
  }
}

export type HostKeyCaller = { address: string } | undefined;

export type HostKeyRouteDeps = {
  dir: string;
  allowedOrigin: string;
  delegation: HostKeyDelegation | undefined;
  warn: (line: string) => void;
};

function errorResponse(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

/**
 * `GET` and `POST /api/ticket-landia/bootstrap/host-key` (spec 15, step 8).
 * Only the install's owner may call them, from the Connect origin. `GET`
 * reports the delegation; `POST` starts an approval and is idempotent:
 * with a valid delegation it does nothing, and while an approval is under
 * way it answers that one. `POST ?restart=1` replaces an approval the owner
 * abandoned.
 */
export function handleHostKey(
  action: "status" | "start" | "restart",
  origin: string | null,
  caller: HostKeyCaller,
  deps: HostKeyRouteDeps,
): Response {
  if (!caller) {
    return errorResponse(401, "UNAUTHENTICATED", "Sign in first.");
  }
  const actor = caller.address.toLowerCase();
  if (origin !== null && origin !== deps.allowedOrigin) {
    deps.warn(logLine("host_key_refused_origin", actor, { origin }));
    return errorResponse(
      403,
      "ORIGIN_NOT_ALLOWED",
      "This origin may not call the local Switchboard.",
    );
  }
  const owner = installOwner(deps.dir);
  if (!owner) {
    return errorResponse(409, "NOT_CLAIMED", "Claim this install first.");
  }
  if (owner !== actor) {
    deps.warn(logLine("host_key_refused_caller", actor, {}));
    return errorResponse(
      403,
      "NOT_OWNER",
      "Only the install's owner may delegate its key.",
    );
  }
  if (!deps.delegation) {
    return errorResponse(
      503,
      "HOST_IDENTITY_UNAVAILABLE",
      "The Switchboard started without its identity.",
    );
  }
  return Response.json(
    action === "status"
      ? deps.delegation.status(owner)
      : deps.delegation.start(owner, action === "restart"),
  );
}

/** The delegation of this desktop's host key, or undefined when the Switchboard has no identity. */
export function desktopDelegation(
  renown: Renown | undefined,
  env: NodeJS.ProcessEnv = process.env,
): HostKeyDelegation | undefined {
  if (!renown) {
    return undefined;
  }
  const credentialFile = path.join(
    path.dirname(installDir(env)),
    ".renown.json",
  );
  return new HostKeyDelegation(renown, {
    now: () => new Date(),
    onDelegated: () => {
      if (existsSync(credentialFile)) {
        chmodSync(credentialFile, 0o600);
      }
      // Connect verifies the bot's writes through the read model; keeping
      // the delegation now lets it answer for the host key offline.
      const user = renown.user;
      if (user?.credential) {
        keepVerified(
          desktopCredentialKeep(env),
          user.credential,
          user.chainId,
          new Date(),
        ).catch((error: unknown) => {
          console.warn(
            logLine("host_key_not_kept", user.address.toLowerCase(), {
              message: error instanceof Error ? error.message : String(error),
            }),
          );
        });
      }
    },
    log: (event, fields) => {
      console.info(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "info",
          component: "route:bootstrap-host-key",
          event,
          ...fields,
        }),
      );
    },
  });
}

function logLine(
  event: string,
  actor: string,
  fields: Record<string, unknown>,
) {
  return JSON.stringify({
    ts: new Date().toISOString(),
    level: "warn",
    component: "route:bootstrap-host-key",
    event,
    actor,
    ...fields,
  });
}
