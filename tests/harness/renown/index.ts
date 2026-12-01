import {
  buildAndSignCredential,
  MemoryKeyStorage,
  RenownCryptoBuilder,
  RenownCryptoSigner,
  type PowerhouseVerifiableCredential,
  type RenownCrypto,
} from "@renown/sdk/node";
import { createServer, type Server } from "node:http";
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
  bearerToken(audience?: string): Promise<string>;
};

export type CredentialLookup = {
  path: string;
  address: string;
  appKey: string;
  found: boolean;
  /** "browser" when a page (Connect) asked, "node" otherwise. */
  client: "browser" | "node";
};

/** A wallet whose key derives from its name, so addresses are stable. */
export function testWallet(name: string): PrivateKeyAccount {
  return privateKeyToAccount(keccak256(toHex(`ticket-landia-test:${name}`)));
}

function keyOf(address: string, chainId: number | string, appKey: string) {
  return `${address.toLowerCase()}|${chainId}|${appKey}`;
}

/**
 * Stands in for the remote Renown service and nothing else. It answers the
 * two REST calls the installed `@renown/sdk` makes:
 *
 * - `GET /api/switchboard`: 404, so callers use the REST lookup below.
 * - `GET /api/auth/credential?address&chainId&connectId&appId`: the
 *   credential the wallet signed for that app key, or 404.
 *
 * Credentials are real EIP-712 signatures by the test wallet, so Connect's
 * and Switchboard's trust policies verify them with their own code.
 */
export class RenownDouble {
  readonly lookups: CredentialLookup[] = [];
  #credentials = new Map<string, PowerhouseVerifiableCredential>();
  #server: Server;
  #url = "";

  private constructor() {
    this.#server = createServer((request, response) => {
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
        const credential = this.#credentials.get(
          keyOf(address, chainId, appKey),
        );
        this.lookups.push({
          path: url.pathname,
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
      response.writeHead(404).end(JSON.stringify({ error: "not found" }));
    });
  }

  static async start(): Promise<RenownDouble> {
    const double = new RenownDouble();
    await new Promise<void>((resolve) =>
      double.#server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = double.#server.address() as AddressInfo;
    double.#url = `http://127.0.0.1:${port}`;
    return double;
  }

  /** The base URL to put in `connect.renown.url` and Switchboard's `auth.renown.url`. */
  get url(): string {
    return this.#url;
  }

  /** Signs a credential that binds `appKey` to the wallet, as a Renown sign-in does. */
  async issue(
    wallet: PrivateKeyAccount,
    appKey: string,
    appName = "ticket-landia-test",
  ): Promise<PowerhouseVerifiableCredential> {
    const credential = await buildAndSignCredential({
      signTypedData: (args) => wallet.signTypedData(args),
      address: wallet.address,
      chainId: TEST_CHAIN_ID,
      app: appName,
      appId: appKey,
    });
    this.#credentials.set(
      keyOf(wallet.address, TEST_CHAIN_ID, appKey),
      credential,
    );
    return credential;
  }

  /** Forgets the credential, as a user who revokes the app. */
  revoke(address: string, appKey: string): void {
    this.#credentials.delete(keyOf(address, TEST_CHAIN_ID, appKey));
  }

  /** A wallet, a fresh app key and a credential that binds them. */
  async identity(
    name: string,
    kind: IdentityKind = "user",
    options: { issue?: boolean } = {},
  ): Promise<TestIdentity> {
    const wallet = testWallet(name);
    const crypto = await new RenownCryptoBuilder()
      .withKeyPairStorage(new MemoryKeyStorage())
      .build();
    const address = wallet.address.toLowerCase() as `0x${string}`;
    const appName = `ticket-landia-${kind}`;
    const signer = new RenownCryptoSigner(crypto, appName, {
      address,
      networkId: TEST_NETWORK_ID,
      chainId: TEST_CHAIN_ID,
    });
    if (options.issue ?? true) await this.issue(wallet, crypto.did, appName);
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
      bearerToken: (audience) =>
        crypto.getBearerToken(address, audience ? { aud: audience } : {}),
    };
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve, reject) =>
      this.#server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}
