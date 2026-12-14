// The server half of the client version gate (15 "Upgrades and version
// skew"): with ISSUEYARD_MIN_CLIENT_VERSION=2.0.0, an older or unlabelled
// client can't write through the index subgraph, the GitHub routes or the
// pairing routes, and the MCP route turns away only clients that say they
// are old.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
  MIN_CLIENT_VERSION,
} from "../../packages/agent-client/src/version.js";
import { serverUrl } from "../harness/agents/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import { startTracker, type Tracker } from "../harness/tracker/index.js";

const MINIMUM = "2.0.0";

let tracker: Tracker;
let alice: TestIdentity;
const before = process.env.ISSUEYARD_MIN_CLIENT_VERSION;

beforeAll(async () => {
  process.env.ISSUEYARD_MIN_CLIENT_VERSION = MINIMUM;
  tracker = await startTracker();
  alice = await tracker.identity("alice");
}, 120_000);

afterAll(async () => {
  await tracker?.stop();
  if (before === undefined) delete process.env.ISSUEYARD_MIN_CLIENT_VERSION;
  else process.env.ISSUEYARD_MIN_CLIENT_VERSION = before;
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
    await send("/graphql/issueyard", version, { body: { query } })
  ).json()) as Answer;

const MUTATION = "mutation { createAccount { address } }";

type TypeRef = {
  kind: string;
  name: string | null;
  ofType: TypeRef | null;
};
type Introspected = {
  __schema: {
    mutationType: {
      fields: {
        name: string;
        type: TypeRef;
        args: { name: string; type: TypeRef }[];
      }[];
    };
    types: {
      name: string;
      kind: string;
      enumValues: { name: string }[] | null;
      inputFields: { name: string; type: TypeRef }[] | null;
    }[];
  };
};

const TYPE_REF =
  "kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } }";
const INTROSPECTION = `{ __schema { mutationType { fields { name type { ${TYPE_REF} } args { name type { ${TYPE_REF} } } } }
  types { name kind enumValues { name } inputFields { name type { ${TYPE_REF} } } } } }`;

const SCALARS: Record<string, unknown> = {
  Int: 1,
  Float: 1,
  Boolean: true,
  EthereumAddress: `0x${"1".repeat(40)}`,
  URL: "https://example.test",
  DateTime: "2026-01-01T00:00:00.000Z",
  JSONObject: {},
};

const isObject = (type: TypeRef): boolean =>
  type.kind === "OBJECT" || (!!type.ofType && isObject(type.ofType));

const typeText = (type: TypeRef): string =>
  type.kind === "NON_NULL"
    ? `${typeText(type.ofType!)}!`
    : type.kind === "LIST"
      ? `[${typeText(type.ofType!)}]`
      : type.name!;

/** A valid value of `type`, so the document passes validation and reaches the gate. */
function valueOf(
  type: TypeRef,
  types: Introspected["__schema"]["types"],
): unknown {
  if (type.kind === "NON_NULL") return valueOf(type.ofType!, types);
  if (type.kind === "LIST") return [valueOf(type.ofType!, types)];
  const named = types.find((entry) => entry.name === type.name);
  if (named?.kind === "ENUM") return named.enumValues![0].name;
  if (named?.kind === "INPUT_OBJECT")
    return Object.fromEntries(
      named.inputFields!.map((field) => [
        field.name,
        valueOf(field.type, types),
      ]),
    );
  return type.name! in SCALARS ? SCALARS[type.name!] : "x";
}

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

  // AC 15-9, AC 18-16
  it("refuses every mutation of the schema without the header or below the minimum", async () => {
    const schema = (
      (await (
        await send("/graphql/issueyard", MINIMUM, {
          body: { query: INTROSPECTION },
        })
      ).json()) as { data: Introspected }
    ).data.__schema;
    const fields = schema.mutationType.fields;
    expect(fields.length).toBeGreaterThan(30);
    const accepted: string[] = [];
    for (const field of fields) {
      const declared = field.args
        .map((arg) => `$${arg.name}: ${typeText(arg.type)}`)
        .join(", ");
      const passed = field.args
        .map((arg) => `${arg.name}: $${arg.name}`)
        .join(", ");
      const query = `mutation ${declared ? `(${declared})` : ""} { ${field.name}${passed ? `(${passed})` : ""}${isObject(field.type) ? " { __typename }" : ""} }`;
      const variables = Object.fromEntries(
        field.args.map((arg) => [arg.name, valueOf(arg.type, schema.types)]),
      );
      for (const version of [undefined, "1.9.9"]) {
        const answer = (await (
          await send("/graphql/issueyard", version, {
            body: { query, variables },
          })
        ).json()) as Answer;
        if (answer.errors?.[0]?.extensions?.code !== "CLIENT_TOO_OLD")
          accepted.push(`${field.name} (${version ?? "no header"})`);
      }
    }
    expect(accepted).toEqual([]);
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

  it("tells a signed-out browser whether the desktop app's window serves this Switchboard", async () => {
    const desktopApp = async () => {
      const answer = (await (
        await send("/graphql/issueyard-public", undefined, {
          signedIn: false,
          body: { query: "query { publicServerInfo { desktopApp } }" },
        })
      ).json()) as Answer;
      expect(answer.errors).toBeUndefined();
      return (
        answer.data?.publicServerInfo as { desktopApp?: boolean } | undefined
      )?.desktopApp;
    };
    const shell = process.env.ISSUEYARD_DESKTOP_SHELL;
    try {
      delete process.env.ISSUEYARD_DESKTOP_SHELL;
      expect(await desktopApp()).toBe(false);
      process.env.ISSUEYARD_DESKTOP_SHELL = "1";
      expect(await desktopApp()).toBe(true);
    } finally {
      if (shell === undefined) delete process.env.ISSUEYARD_DESKTOP_SHELL;
      else process.env.ISSUEYARD_DESKTOP_SHELL = shell;
    }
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
    process.env.ISSUEYARD_MIN_CLIENT_VERSION = "v2.0.0";
    try {
      const answer = await graphql(MUTATION, "3.0.0");
      expect(answer.errors?.[0]?.extensions).toMatchObject({
        code: "CLIENT_TOO_OLD",
      });
    } finally {
      process.env.ISSUEYARD_MIN_CLIENT_VERSION = MINIMUM;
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
  // AC 10-59
  it("takes MIN_CLIENT_VERSION as the minimum when the environment doesn't set one", async () => {
    delete process.env.ISSUEYARD_MIN_CLIENT_VERSION;
    try {
      const answer = await graphql(
        "query { serverInfo { version minimumClientVersion } }",
        undefined,
      );
      expect(answer.data?.serverInfo).toEqual({
        version: CLIENT_VERSION,
        minimumClientVersion: MIN_CLIENT_VERSION,
      });
      expect(
        (await graphql(MUTATION, MIN_CLIENT_VERSION)).errors,
      ).toBeUndefined();
      expect(
        (await graphql(MUTATION, "1.0.4")).errors?.[0]?.extensions,
      ).toMatchObject({
        code: "CLIENT_TOO_OLD",
      });
    } finally {
      process.env.ISSUEYARD_MIN_CLIENT_VERSION = MINIMUM;
    }
  });
});
