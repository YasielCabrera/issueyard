import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { refuseRevokedAgents } from "./agent-revocation.js";

const AGENT_KEYS = Symbol.for("ticket-landia.revoked-agent-keys");
const DEVICE_KEYS = Symbol.for("ticket-landia.refused-device-keys");
const ALICE = "0xa11ce00000000000000000000000000000000001";
const BOB = "0xb0b0000000000000000000000000000000000002";

type Holder = Record<symbol, Set<string> | undefined>;
const sets = () => globalThis as unknown as Holder;

/** A bearer token as Renown issues it, without a valid signature: the plugin doesn't check one. */
function token(address: string, key: string) {
  const payload = Buffer.from(
    JSON.stringify({
      vc: { credentialSubject: { address } },
      sub: key,
      iss: key,
    }),
  ).toString("base64url");
  return `Bearer header.${payload}.signature`;
}

let server: Server;
let base: string;

beforeEach(async () => {
  sets()[AGENT_KEYS] = new Set();
  sets()[DEVICE_KEYS] = new Set();
  server = createServer((_request, response) => response.end("served"));
  refuseRevokedAgents(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const get = async (path: string, authorization?: string) => {
  const response = await fetch(`${base}${path}`, {
    headers: authorization ? { authorization } : {},
  });
  return { status: response.status, body: await response.text() };
};

describe("the revocation plugin", () => {
  it("serves a token nobody revoked, and a request with no token", async () => {
    expect((await get("/graphql", token(ALICE, "did:key:a"))).status).toBe(200);
    expect((await get("/graphql")).status).toBe(200);
  });

  it("refuses a revoked agent key everywhere but the MCP route", async () => {
    sets()[AGENT_KEYS]!.add("did:key:agent");
    const agent = token(ALICE, "did:key:agent");
    const refused = await get("/graphql", agent);
    expect(refused.status).toBe(401);
    expect(refused.body).toContain("This agent was revoked");
    expect((await get("/api/ticket-landia/mcp", agent)).status).toBe(200);
  });

  // AC 04-12
  it("refuses a signed-out device on every path, MCP included, and says so", async () => {
    sets()[DEVICE_KEYS]!.add(`${ALICE}|did:key:laptop`);
    const laptop = token(ALICE, "did:key:laptop");
    for (const path of [
      "/graphql",
      "/graphql/ticket-landia",
      "/api/ticket-landia/mcp",
    ]) {
      const refused = await get(path, laptop);
      expect(refused.status, path).toBe(401);
      expect(refused.body).toContain("This device was signed out");
    }
  });

  it("refuses the device's address and key together, and no other pair", async () => {
    sets()[DEVICE_KEYS]!.add(`${ALICE}|did:key:laptop`);
    expect((await get("/graphql", token(ALICE, "did:key:phone"))).status).toBe(
      200,
    );
    expect((await get("/graphql", token(BOB, "did:key:laptop"))).status).toBe(
      200,
    );
    expect(
      (
        await get(
          "/graphql",
          token(ALICE.toUpperCase().replace("0X", "0x"), "did:key:laptop"),
        )
      ).status,
    ).toBe(401);
  });

  it("serves a malformed token to the Switchboard, which refuses it itself", async () => {
    expect((await get("/graphql", "Bearer not-a-jwt")).status).toBe(200);
    expect((await get("/graphql", "Bearer a.!!.c")).status).toBe(200);
  });
});
