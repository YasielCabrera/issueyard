import {
  buildAndSignCredential,
  MemoryKeyStorage,
  RenownCryptoBuilder,
  RenownCryptoSigner,
  type PowerhouseVerifiableCredential,
  type RenownCrypto,
} from "@renown/sdk/node";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { keccak256, toHex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

export const TEST_CHAIN_ID = 1;
export const TEST_NETWORK_ID = "eip155";

export type IdentityKind = "user" | "device" | "agent" | "bot";

/** A wallet address plus one app key that a credential binds to it. */
export type TestIdentity = {
  name: string;
  kind: IdentityKind;
  /** Lowercase `0x` address of the wallet. */
  address: `0x${string}`;
  /** `did:pkh:eip155:1:<address>` */
  did: string;
  /** The app key, a `did:key`. */
  appKey: string;
  appName: string;
  wallet: PrivateKeyAccount;
  crypto: RenownCrypto;
  /** Signs actions as this address and app key, as Connect's signer does. */
  signer: RenownCryptoSigner;
  /** A bearer token for GraphQL calls, as Connect sends it. */
  bearerToken(): Promise<string>;
};

export type CredentialLookup = {
  address: string;
  appKey: string;
  found: boolean;
  /** "browser" when a page (Connect) asked, "node" otherwise. */
  client: "browser" | "node";
};

/** A wallet whose key derives from its name, so addresses are stable. */
export function testWallet(name: string): PrivateKeyAccount {
  return privateKeyToAccount(keccak256(toHex(`issueyard-test:${name}`)));
}

function keyOf(address: string, chainId: number | string, appKey: string) {
  return `${address.toLowerCase()}|${chainId}|${appKey}`;
}

/** The Renown profile a sign-in page account shows, as `/api/profile` answers it. */
export type TestProfile = { username?: string; userImage?: string };

export type DoubleOptions = {
  /**
   * What `/api/auth/credential` answers for an expired credential. The real
   * service's answer is part of Q37 and not known; the SDK's own
   * Switchboard-backed source drops expired rows, so `hide` is the default.
   */
  expired?: "hide" | "serve";
  /** Lifetime of a credential the sign-in page issues. The SDK's default is 7 days. */
  lifetimeDays?: number;
  /**
   * The address to listen on. The default, `127.0.0.1`, keeps the double to
   * the test's own machine; the topology layer binds `0.0.0.0` so containers
   * on its network reach it.
   */
  host?: string;
  /** The port to listen on. The default lets the OS pick one. */
  port?: number;
  /** What `url` answers, for a double reached by a name other than loopback. */
  publicUrl?: string;
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

async function formBody(request: IncomingMessage): Promise<URLSearchParams> {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  return new URLSearchParams(body);
}

/**
 * Stands in for the remote Renown service and nothing else. It answers the
 * REST calls the installed `@renown/sdk` makes:
 *
 * - `GET /api/switchboard`: 404, so callers use the REST lookup below.
 * - `GET /api/auth/credential?address&chainId&connectId&appId`: the
 *   credential the wallet signed for that app key, or 404.
 * - `POST /api/profile`: the profile of an account, or 404.
 *
 * and the page Connect opens for a redirect sign-in, `GET /?app&connect&
 * network&chain&returnUrl` (`openRenown` in `@powerhousedao/reactor-browser`).
 * It lists the accounts added with `account()`; choosing one issues a
 * credential for the `connect` key and returns to `returnUrl` with
 * `?user=did:pkh:eip155:1:<address>`, as the real page does after the wallet
 * signs.
 *
 * It also serves Renown's console session, which `consoleLogin` in
 * `@renown/sdk` drives for `ph login` and for the desktop Switchboard's own
 * key: `GET /console?session&connect&app` lists the accounts; approving one
 * issues a credential for the `connect` key and completes the session, and
 * `GET /api/console/session/:id` answers `{ status: "pending" }` until then
 * and `{ status: "ready", did }` after. As on the real page, a key that still
 * holds a valid credential completes the session with that one: nothing new
 * is signed, whatever `expiresInDays` asks.
 *
 * Credentials are real EIP-712 signatures by the test wallet, so Connect's
 * and Switchboard's trust policies verify them with their own code.
 */
export class RenownDouble {
  readonly lookups: CredentialLookup[] = [];
  /** Every sign-in the page completed: account name, address and app key. */
  readonly signIns: { name: string; address: string; appKey: string }[] = [];
  /** Every key the console page delegated: account name, address, the key and the session. */
  readonly consoleApprovals: {
    name: string;
    address: string;
    appKey: string;
    session: string;
  }[] = [];
  /** Console sessions the page completed, by session id: the approver's `did:pkh`. */
  #sessions = new Map<string, string>();
  #credentials = new Map<string, PowerhouseVerifiableCredential>();
  #accounts = new Map<string, TestProfile>();
  #options: Required<Omit<DoubleOptions, "publicUrl">> &
    Pick<DoubleOptions, "publicUrl">;
  #server: Server;
  #url = "";
  #port = 0;

  private constructor(options: DoubleOptions) {
    this.#options = {
      expired: "hide",
      lifetimeDays: 7,
      host: "127.0.0.1",
      port: 0,
      ...options,
    };
    this.#server = createServer((request, response) => {
      void this.#handle(request, response).catch((error: unknown) => {
        response.writeHead(500).end(JSON.stringify({ error: String(error) }));
      });
    });
  }

  async #handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = new URL(request.url ?? "/", "http://renown.test");
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("access-control-allow-headers", "*");
    response.setHeader("content-type", "application/json");
    // No keep-alive: a client reusing a socket the server just closed gets
    // ECONNRESET, which the SDK's login doesn't retry.
    response.setHeader("connection", "close");
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    if (url.pathname === "/api/auth/credential") {
      const address = url.searchParams.get("address") ?? "";
      const chainId = url.searchParams.get("chainId") ?? "";
      const appKey =
        url.searchParams.get("appId") ??
        url.searchParams.get("connectId") ??
        "";
      const stored = this.#credentials.get(keyOf(address, chainId, appKey));
      const credential =
        stored &&
        this.#options.expired === "hide" &&
        stored.expirationDate &&
        Date.parse(stored.expirationDate) <= Date.now()
          ? undefined
          : stored;
      this.lookups.push({
        address: address.toLowerCase(),
        appKey,
        found: Boolean(credential),
        client: /Mozilla|Chrome/.test(request.headers["user-agent"] ?? "")
          ? "browser"
          : "node",
      });
      response
        .writeHead(credential ? 200 : 404)
        .end(JSON.stringify({ credential: credential ?? null }));
      return;
    }
    if (url.pathname === "/api/profile" && request.method === "POST") {
      let body = "";
      for await (const chunk of request) body += String(chunk);
      const { ethAddress } = JSON.parse(body) as { ethAddress?: string };
      const found = [...this.#accounts].find(
        ([name]) =>
          testWallet(name).address.toLowerCase() === ethAddress?.toLowerCase(),
      );
      if (!found?.[1].username && !found?.[1].userImage) {
        response.writeHead(404).end(JSON.stringify({ profile: null }));
        return;
      }
      const [name, profile] = found;
      response.writeHead(200).end(
        JSON.stringify({
          profile: {
            documentId: `profile-${name}`,
            ethAddress: testWallet(name).address,
            username: profile.username ?? null,
            userImage: profile.userImage ?? null,
          },
        }),
      );
      return;
    }
    if (url.pathname === "/console" && request.method === "GET") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.writeHead(200).end(this.#consolePage(url.searchParams));
      return;
    }
    if (url.pathname === "/console" && request.method === "POST") {
      const form = await formBody(request);
      const name = form.get("account") ?? "";
      const session = form.get("session") ?? "";
      const appKey = form.get("connect") ?? "";
      if (
        !this.#accounts.has(name) ||
        !session ||
        !appKey.startsWith("did:key:")
      ) {
        response.writeHead(400).end(JSON.stringify({ error: "bad approval" }));
        return;
      }
      const wallet = testWallet(name);
      const address = wallet.address.toLowerCase();
      if (!this.#holdsValid(address, appKey)) {
        await this.issue(wallet, appKey, "switchboard", {
          lifetimeDays: consoleLifetime(
            form.get("expiresInDays"),
            this.#options.lifetimeDays,
          ),
        });
      }
      this.#sessions.set(
        session,
        `did:pkh:${TEST_NETWORK_ID}:${TEST_CHAIN_ID}:${address}`,
      );
      this.consoleApprovals.push({ name, address, appKey, session });
      response.setHeader("content-type", "text/html; charset=utf-8");
      response
        .writeHead(200)
        .end(
          `<!doctype html><meta charset="utf-8"><title>Renown double</title><h1>Approved</h1><p>${escapeHtml(appKey)} may sign as ${escapeHtml(address)}. You can close this tab.</p>`,
        );
      return;
    }
    const poll = /^\/api\/console\/session\/([^/]+)$/.exec(url.pathname);
    if (poll && request.method === "GET") {
      const did = this.#sessions.get(decodeURIComponent(poll[1]));
      response
        .writeHead(200)
        .end(
          JSON.stringify(
            did ? { status: "ready", did } : { status: "pending" },
          ),
        );
      return;
    }
    if (url.pathname === "/" && request.method === "GET") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.writeHead(200).end(this.#signInPage(url.searchParams));
      return;
    }
    if (url.pathname === "/sign-in" && request.method === "POST") {
      const form = await formBody(request);
      const name = form.get("account") ?? "";
      const appKey = form.get("connect") ?? "";
      const returnUrl = new URL(form.get("returnUrl") ?? "");
      if (!this.#accounts.has(name) || !appKey.startsWith("did:key:")) {
        response.writeHead(400).end(JSON.stringify({ error: "bad sign-in" }));
        return;
      }
      if (!["http:", "https:"].includes(returnUrl.protocol)) {
        response.writeHead(400).end(JSON.stringify({ error: "returnUrl" }));
        return;
      }
      const wallet = testWallet(name);
      await this.issue(wallet, appKey, "connect", {
        lifetimeDays: this.#options.lifetimeDays,
      });
      const address = wallet.address.toLowerCase();
      this.signIns.push({ name, address, appKey });
      returnUrl.searchParams.set(
        "user",
        `did:pkh:${TEST_NETWORK_ID}:${TEST_CHAIN_ID}:${address}`,
      );
      response.writeHead(303, { location: returnUrl.toString() }).end();
      return;
    }
    response.writeHead(404).end(JSON.stringify({ error: "not found" }));
  }

  #consolePage(params: URLSearchParams): string {
    const hidden = (name: string) =>
      `<input type="hidden" name="${name}" value="${escapeHtml(params.get(name) ?? "")}">`;
    const buttons = [...this.#accounts.keys()]
      .map(
        (name) =>
          `<button type="submit" name="account" value="${escapeHtml(name)}">Approve as ${escapeHtml(name)}</button>`,
      )
      .join("\n");
    return `<!doctype html><meta charset="utf-8"><title>Renown double</title>
<h1>Renown double console</h1>
<p>Authorize ${escapeHtml(params.get("connect") ?? "")}</p>
<form method="post" action="/console">${hidden("session")}${hidden("connect")}${hidden("expiresInDays")}
${buttons}
</form>`;
  }

  #signInPage(params: URLSearchParams): string {
    const hidden = (name: string) =>
      `<input type="hidden" name="${name}" value="${escapeHtml(params.get(name) ?? "")}">`;
    const buttons = [...this.#accounts.keys()]
      .map(
        (name) =>
          `<button type="submit" name="account" value="${escapeHtml(name)}">Sign in as ${escapeHtml(name)}</button>`,
      )
      .join("\n");
    return `<!doctype html><meta charset="utf-8"><title>Renown double</title>
<h1>Renown double</h1>
<p>Signing in app ${escapeHtml(params.get("connect") ?? "")}</p>
<form method="post" action="/sign-in">${hidden("connect")}${hidden("returnUrl")}
${buttons}
</form>`;
  }

  static async start(options: DoubleOptions = {}): Promise<RenownDouble> {
    const double = new RenownDouble(options);
    await double.#listen(double.#options.port);
    return double;
  }

  async #listen(port: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(port, this.#options.host, () => {
        this.#server.off("error", reject);
        resolve();
      });
    });
    this.#port = (this.#server.address() as AddressInfo).port;
    this.#url =
      this.#options.publicUrl ??
      `http://${this.#options.host === "0.0.0.0" ? "127.0.0.1" : this.#options.host}:${this.#port}`;
  }

  /** Whether the double accepts connections. */
  get online(): boolean {
    return this.#server.listening;
  }

  /**
   * Stops accepting connections, as an unreachable service does, and keeps
   * its credentials. `goOnline()` listens again on the same URL.
   */
  async goOffline(): Promise<void> {
    if (!this.online) return;
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  async goOnline(): Promise<void> {
    if (!this.online) await this.#listen(this.#port);
  }

  /**
   * Adds an account the sign-in page offers, with the profile `/api/profile`
   * answers for it. Returns its lowercase address.
   */
  account(name: string, profile: TestProfile = {}): `0x${string}` {
    this.#accounts.set(name, profile);
    return testWallet(name).address.toLowerCase() as `0x${string}`;
  }

  /** The base URL to put in `connect.renown.url` and Switchboard's `auth.renown.url`. */
  get url(): string {
    return this.#url;
  }

  #holdsValid(address: string, appKey: string): boolean {
    const held = this.#credentials.get(keyOf(address, TEST_CHAIN_ID, appKey));
    return (
      held !== undefined &&
      (!held.expirationDate || Date.parse(held.expirationDate) > Date.now())
    );
  }

  /** Signs a credential that binds `appKey` to the wallet, as a Renown sign-in does. */
  async issue(
    wallet: PrivateKeyAccount,
    appKey: string,
    appName = "issueyard-test",
    options: { lifetimeDays?: number } = {},
  ): Promise<PowerhouseVerifiableCredential> {
    const credential = await buildAndSignCredential({
      signTypedData: (args) => wallet.signTypedData(args),
      address: wallet.address,
      chainId: TEST_CHAIN_ID,
      app: appName,
      appId: appKey,
      expiresInDays: options.lifetimeDays ?? this.#options.lifetimeDays,
    });
    this.#credentials.set(
      keyOf(wallet.address, TEST_CHAIN_ID, appKey),
      credential,
    );
    return credential;
  }

  /**
   * What a person does on the console page `approveUrl` names: approve the
   * session's key as `account`, through the page's own form.
   */
  async approveConsole(approveUrl: string, account: string): Promise<void> {
    const params = new URL(approveUrl).searchParams;
    const response = await fetch(`${this.#url}/console`, {
      method: "POST",
      body: new URLSearchParams({
        session: params.get("session") ?? "",
        connect: params.get("connect") ?? "",
        expiresInDays: params.get("expiresInDays") ?? "",
        account,
      }),
    });
    if (!response.ok) {
      throw new Error(`console approval failed: ${response.status}`);
    }
  }

  /** Changes how long the credentials issued from now on last. */
  setLifetimeDays(days: number): void {
    this.#options.lifetimeDays = days;
  }

  /** Forgets the credential, as a user who revokes the app. */
  revoke(address: string, appKey: string): void {
    this.#credentials.delete(keyOf(address, TEST_CHAIN_ID, appKey));
  }

  /** A wallet, a fresh app key and a credential that binds them. */
  async identity(
    name: string,
    kind: IdentityKind = "user",
    options: { issue?: boolean; lifetimeDays?: number } = {},
  ): Promise<TestIdentity> {
    const wallet = testWallet(name);
    const crypto = await new RenownCryptoBuilder()
      .withKeyPairStorage(new MemoryKeyStorage())
      .build();
    const address = wallet.address.toLowerCase() as `0x${string}`;
    const appName = `issueyard-${kind}`;
    const signer = new RenownCryptoSigner(crypto, appName, {
      address,
      networkId: TEST_NETWORK_ID,
      chainId: TEST_CHAIN_ID,
    });
    if (options.issue ?? true) {
      await this.issue(wallet, crypto.did, appName, options);
    }
    return {
      name,
      kind,
      address,
      did: `did:pkh:${TEST_NETWORK_ID}:${TEST_CHAIN_ID}:${address}`,
      appKey: crypto.did,
      appName,
      wallet,
      crypto,
      signer,
      bearerToken: () => crypto.getBearerToken(address, {}),
    };
  }

  async stop(): Promise<void> {
    await this.goOffline();
  }
}

/**
 * The console page's `expiresInDays`, read as Renown reads it
 * (`utils/credential-validity.ts`): whole days from 1, clamped to 365, else
 * the default lifetime.
 */
function consoleLifetime(
  value: string | null,
  fallback: number | undefined,
): number | undefined {
  if (!value || !/^\d+$/.test(value) || Number(value) < 1) return fallback;
  return Math.min(Number(value), 365);
}

/** An `xdg-open` that approves the CLI's console page as `BOT_ACCOUNT`. */
export const CONSOLE_STUB = `#!/bin/sh
exec node -e '
const u = new URL(process.argv[1]);
fetch(u.origin + "/console", { method: "POST", body: new URLSearchParams({
  session: u.searchParams.get("session") ?? "",
  connect: u.searchParams.get("connect") ?? "",
  account: process.env.BOT_ACCOUNT,
}) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));
' "$1"
`;
