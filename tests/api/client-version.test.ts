// The server half of the client version gate (15 "Upgrades and version
// skew"): with TICKET_LANDIA_MIN_CLIENT_VERSION=2.0.0, an older or unlabelled
// client can't write through the index subgraph, the GitHub routes or the
// pairing routes, and the MCP route turns away only clients that say they
// are old.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { serverUrl } from "../harness/agents/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import { startTracker, type Tracker } from "../harness/tracker/index.js";

const MINIMUM = "2.0.0";

let tracker: Tracker;
let alice: TestIdentity;
const before = process.env.TICKET_LANDIA_MIN_CLIENT_VERSION;

beforeAll(async () => {
  process.env.TICKET_LANDIA_MIN_CLIENT_VERSION = MINIMUM;
  tracker = await startTracker();
  alice = await tracker.identity("alice");
}, 120_000);

afterAll(async () => {
  await tracker?.stop();
  if (before === undefined) delete process.env.TICKET_LANDIA_MIN_CLIENT_VERSION;
  else process.env.TICKET_LANDIA_MIN_CLIENT_VERSION = before;
});

type Answer = {
  data?: Record<string, unknown> | null;
  errors?: { extensions?: Record<string, unknown> }[];
};

async function send(
  path: string,
  version: string | undefined,
  init: { method?: string; body?: unknown; signedIn?: boolean } = {},
) {
  const url = path.startsWith("/graphql")
    ? `${tracker.switchboard.url}${path}`
    : `${serverUrl(tracker)}${path}`;
  return fetch(url, {
    method: init.method ?? "POST",
    headers: {
      "content-type": "application/json",
      ...(version === undefined ? {} : { [CLIENT_VERSION_HEADER]: version }),
      ...(init.signedIn === false
        ? {}
        : { authorization: `Bearer ${await alice.bearerToken()}` }),
    },
    ...(init.body === undefined || init.method === "GET"
      ? {}
      : { body: JSON.stringify(init.body) }),
  });
}

const graphql = async (query: string, version: string | undefined) =>
  (await (
    await send("/graphql/ticket-landia", version, { body: { query } })
  ).json()) as Answer;

const MUTATION = "mutation { createAccount { address } }";

describe("client version gate", () => {
  // AC 15-9
  it("refuses a mutation without the header or below the minimum, and serves one at the minimum", async () => {
    for (const version of [undefined, "1.9.9"]) {
      const answer = await graphql(MUTATION, version);
      expect(answer.errors?.[0]?.extensions).toMatchObject({
        code: "CLIENT_TOO_OLD",
        minimumClientVersion: MINIMUM,
      });
      expect(answer.data?.createAccount ?? null).toBeNull();
    }
    const current = await graphql(MUTATION, MINIMUM);
    expect(current.errors).toBeUndefined();
    expect(current.data?.createAccount).toBeTruthy();
  });

  // AC 15-9
  it("answers queries from a client without the header, so it can show Update required", async () => {
    const answer = await graphql(
      "query { serverInfo { minimumClientVersion } }",
      undefined,
    );
    expect(answer.errors).toBeUndefined();
    expect(answer.data?.serverInfo).toEqual({ minimumClientVersion: MINIMUM });
  });

  // AC 15-9
  it("answers 426 CLIENT_TOO_OLD on a GitHub route and on each pairing route to a client below the minimum", async () => {
    const routes = [
      ["GET", "/github/status?workspaceId=w"],
      ["POST", "/agents/pairings"],
      ["GET", "/agents/pairings/p"],
      ["POST", "/agents/pairings/p/reject"],
      ["POST", "/agents/pair"],
      ["GET", "/agents/pair/p"],
    ] as const;
    for (const [method, path] of routes)
      for (const version of [undefined, "1.9.9"]) {
        const refused = await send(path, version, { method, body: {} });
        expect(refused.status, `${method} ${path} ${version}`).toBe(426);
        expect(await refused.json()).toMatchObject({
          code: "CLIENT_TOO_OLD",
          minimumClientVersion: MINIMUM,
        });
      }
    for (const [method, path] of routes) {
      const served = await send(path, MINIMUM, { method, body: {} });
      expect(served.status, `${method} ${path} at the minimum`).not.toBe(426);
      await served.arrayBuffer();
    }
  });

  // AC 15-9
  it("answers 401 before 426 to a caller that isn't signed in", async () => {
    const routes = [
      ["GET", "/github/status?workspaceId=w"],
      ["POST", "/agents/pairings"],
      ["GET", "/agents/pairings/p"],
      ["POST", "/agents/pairings/p/reject"],
    ] as const;
    for (const [method, path] of routes) {
      const refused = await send(path, undefined, {
        method,
        body: {},
        signedIn: false,
      });
      expect(refused.status, `${method} ${path}`).toBe(401);
      await refused.arrayBuffer();
    }
  });

  // AC 15-9
  it("refuses every versioned request when the minimum isn't a semver version", async () => {
    process.env.TICKET_LANDIA_MIN_CLIENT_VERSION = "v2.0.0";
    try {
      const answer = await graphql(MUTATION, "3.0.0");
      expect(answer.errors?.[0]?.extensions).toMatchObject({
        code: "CLIENT_TOO_OLD",
      });
    } finally {
      process.env.TICKET_LANDIA_MIN_CLIENT_VERSION = MINIMUM;
    }
  });

  // AC 15-9
  it("serves the MCP route without the header and refuses a client that declares an older version", async () => {
    const body = { jsonrpc: "2.0", id: 1, method: "ping" };
    const unlabelled = await send("/mcp", undefined, {
      body,
    });
    expect(unlabelled.status).not.toBe(426);
    await unlabelled.arrayBuffer();
    const old = await send("/mcp", "1.0.0", { body });
    expect(old.status).toBe(426);
    await old.arrayBuffer();
  });

  // AC 15-9
  it("takes the build's own version as the minimum when the environment doesn't set one", async () => {
    delete process.env.TICKET_LANDIA_MIN_CLIENT_VERSION;
    try {
      const answer = await graphql(
        "query { serverInfo { version minimumClientVersion } }",
        undefined,
      );
      expect(answer.data?.serverInfo).toEqual({
        version: CLIENT_VERSION,
        minimumClientVersion: CLIENT_VERSION,
      });
      expect((await graphql(MUTATION, CLIENT_VERSION)).errors).toBeUndefined();
    } finally {
      process.env.TICKET_LANDIA_MIN_CLIENT_VERSION = MINIMUM;
    }
  });
});
