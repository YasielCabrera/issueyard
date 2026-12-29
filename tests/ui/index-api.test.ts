import { projectSubgraphGraphQL, readSubgraphProtocol } from "document-model";
import {
  buildASTSchema,
  Kind,
  parse,
  print,
  validate,
  type DocumentNode,
} from "graphql";
import type { InputOf, SourceOf } from "document-model";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IssueyardSubgraph } from "../../subgraphs/issueyard/index.js";
import type * as Contract from "../../subgraphs/issueyard/schema.js";
import type * as Client from "../../ui/lib/index-api.js";
import {
  graphqlIndexApi,
  INDEX_OPERATIONS,
  IndexApiError,
  type ChangeBatch,
} from "../../ui/lib/index-api.js";
import { CYCLES_OPERATIONS } from "../../ui/screens/cycles/operations.js";
import { DASHBOARD_OPERATIONS } from "../../ui/screens/dashboards/operations.js";
import { INBOX_OPERATIONS } from "../../ui/screens/inbox/operations.js";
import { INITIATIVES_OPERATIONS } from "../../ui/screens/initiatives/operations.js";

function contractSchema() {
  const read = readSubgraphProtocol(IssueyardSubgraph);
  if (read.kind !== "supported") throw new Error(`${read.kind} subgraph`);
  const { definition, diagnostics } = read.protocol.describe();
  if (!definition) throw new Error(JSON.stringify(diagnostics));
  const sdl = parse(print(projectSubgraphGraphQL(definition) as DocumentNode));
  const declared = new Set(
    sdl.definitions.flatMap((d) =>
      "name" in d && d.name ? [d.name.value] : [],
    ),
  );
  const named = new Set<string>();
  const text = print(sdl);
  for (const match of text.matchAll(/:\s*\[?([A-Z]\w*)/g)) named.add(match[1]);
  const scalars = [...named]
    .filter((name) => !declared.has(name))
    .filter(
      (name) => !["String", "Int", "Float", "Boolean", "ID"].includes(name),
    )
    .map((name) => `scalar ${name}`)
    .join("\n");
  return buildASTSchema(parse(`${scalars}\n${text}`), { assumeValidSDL: true });
}

describe("the index API client", () => {
  const schema = contractSchema();

  it.each(Object.entries(INDEX_OPERATIONS))(
    "sends %s as an operation the subgraph's schema accepts",
    (_name, operation) => {
      const document = parse(operation);
      expect(document.definitions[0]?.kind).toBe(Kind.OPERATION_DEFINITION);
      expect(validate(schema, document).map((e) => e.message)).toEqual([]);
    },
  );

  it("accepts every operation of the cycles, initiatives, inbox and dashboards screens", () => {
    const screens = {
      ...CYCLES_OPERATIONS,
      ...INITIATIVES_OPERATIONS,
      ...INBOX_OPERATIONS,
      ...DASHBOARD_OPERATIONS,
    } as Record<string, string>;
    for (const [name, operation] of Object.entries(screens)) {
      const document = parse(operation);
      expect(document.definitions[0]?.kind, name).toBe(
        Kind.OPERATION_DEFINITION,
      );
      expect(
        validate(schema, document).map((e) => e.message),
        name,
      ).toEqual([]);
    }
  });

  it("posts to the subgraph's path with the bearer token and returns the field", async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(Response.json({ data: { firstSortKey: "a0" } })),
    );
    const api = graphqlIndexApi({
      origin: "http://127.0.0.1:7879",
      token: async () => "tok",
      fetch,
    });
    await expect(
      api.firstSortKey({ workspaceId: "w", projectId: "p", statusId: "s" }),
    ).resolves.toBe("a0");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:7879/graphql/issueyard");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer tok");
    expect(
      (JSON.parse(init.body as string) as { variables: unknown }).variables,
    ).toEqual({
      workspaceId: "w",
      projectId: "p",
      statusId: "s",
    });
  });

  it("raises the error's catalog code", async () => {
    const api = graphqlIndexApi({
      origin: "http://x",
      token: async () => undefined,
      fetch: async () =>
        Response.json({
          data: null,
          errors: [{ message: "taken", extensions: { code: "SLUG_TAKEN" } }],
        }),
    });
    const failure = api.createWorkspace({ name: "Acme", slug: "acme" });
    await expect(failure).rejects.toBeInstanceOf(IndexApiError);
    await expect(failure).rejects.toMatchObject({ code: "SLUG_TAKEN" });
  });

  it("asks a Switchboard from before several drives without the arguments it doesn't know", async () => {
    // The schema of 1.0.17 for the three operations that changed.
    const old = buildASTSchema(
      parse(`
        scalar PHID scalar OID scalar URL
        type Membership { id: OID workspaceId: PHID driveId: PHID ownerUrl: URL slug: String name: String joinedAt: String leftAt: String }
        type Account { address: String displayName: String homeUrl: URL driveId: PHID documentId: PHID createdAt: String memberships: [Membership] }
        type Status { state: String slug: String name: String }
        type Created { workspaceId: PHID driveId: PHID slug: String }
        input CreateWorkspaceInput { name: String! slug: String! }
        type Query { membershipStatus(workspaceId: PHID!): Status }
        type Mutation {
          removeMembership(workspaceId: PHID!): Account
          createWorkspace(input: CreateWorkspaceInput!): Created
        }`),
    );
    const answered: Record<string, unknown>[] = [];
    const api = graphqlIndexApi({
      origin: "http://x",
      token: async () => "t",
      fetch: async (_url, init) => {
        const { query, variables } = JSON.parse(init!.body as string) as {
          query: string;
          variables: Record<string, unknown>;
        };
        const invalid = validate(old, parse(query)).map((e) => e.message);
        const extra = (variables.input as { requestId?: string } | undefined)
          ?.requestId;
        if (extra)
          invalid.push(
            'Variable "$input" got invalid value; Field "requestId" is not defined by type "CreateWorkspaceInput".',
          );
        if (invalid.length)
          return Response.json(
            { errors: invalid.map((message) => ({ message })) },
            { status: 400 },
          );
        answered.push(variables);
        const field = /\{ (\w+)/.exec(query)![1];
        return Response.json({ data: { [field]: { state: "MEMBER" } } });
      },
    });
    await api.membershipStatus({ workspaceId: "w", driveId: "d" });
    await api.removeMembership({
      workspaceId: "w",
      driveId: "d",
      membershipId: "m",
      ownerUrl: "https://x",
    });
    await api.createWorkspace({ requestId: "r", name: "Acme", slug: "acme" });
    expect(answered).toEqual([
      { workspaceId: "w" },
      { workspaceId: "w" },
      { input: { name: "Acme", slug: "acme" } },
    ]);
  });

  describe("acceptInvite against owners of every version", () => {
    const MEMBERSHIP = {
      workspaceId: "w",
      driveId: "d",
      slug: "acme",
      name: "Acme",
      role: "MEMBER",
      joinedAt: "2026-12-01T00:00:00.000Z",
      restrictedDriveIds: [],
    };
    type Sent = { query: string; variables: Record<string, unknown> };
    /** An owner whose schema has `acceptInvite(token)` only, as before M9. */
    function oldOwner() {
      const sent: Sent[] = [];
      const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(init!.body as string) as Sent;
        sent.push(body);
        if (body.query.includes("displayName"))
          return Response.json(
            {
              errors: [
                {
                  message:
                    'Unknown argument "displayName" on field "Mutation.acceptInvite".',
                  extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
                },
              ],
            },
            { status: 400 },
          );
        return Response.json({ data: { acceptInvite: MEMBERSHIP } });
      });
      const api = graphqlIndexApi({
        origin: "http://owner.example",
        token: async () => "tok",
        fetch: fetch as unknown as typeof globalThis.fetch,
      });
      return { api, sent };
    }

    it("leaves the argument out when the account has no name", async () => {
      const { api, sent } = oldOwner();
      await expect(
        api.acceptInvite({ token: "t", displayName: null }),
      ).resolves.toEqual(MEMBERSHIP);
      expect(sent).toHaveLength(1);
      expect(sent[0].query).not.toContain("displayName");
      expect(sent[0].variables).toEqual({ token: "t" });
    });

    it("joins an owner that doesn't know the argument once more without it", async () => {
      const { api, sent } = oldOwner();
      await expect(
        api.acceptInvite({ token: "t", displayName: "Maya" }),
      ).resolves.toEqual(MEMBERSHIP);
      expect(sent.map((body) => body.variables)).toEqual([
        { token: "t", displayName: "Maya" },
        { token: "t" },
      ]);
    });

    it("sends the name once to an owner that knows it, and raises its other errors", async () => {
      const sent: Sent[] = [];
      const api = graphqlIndexApi({
        origin: "http://owner.example",
        token: async () => "tok",
        fetch: (async (_url: string, init?: RequestInit) => {
          sent.push(JSON.parse(init!.body as string) as Sent);
          return Response.json({
            data: null,
            errors: [
              { message: "spent", extensions: { code: "INVITE_SPENT" } },
            ],
          });
        }) as unknown as typeof globalThis.fetch,
      });
      await expect(
        api.acceptInvite({ token: "t", displayName: "Maya" }),
      ).rejects.toMatchObject({ code: "INVITE_SPENT" });
      expect(sent).toHaveLength(1);
    });
  });

  it("passes setMemberName's signal to the request", async () => {
    let signal: AbortSignal | null | undefined;
    const api = graphqlIndexApi({
      origin: "http://owner.example",
      token: async () => undefined,
      fetch: (async (_url: string, init?: RequestInit) => {
        signal = init?.signal;
        return Response.json({ data: { setMemberName: "maya" } });
      }) as unknown as typeof globalThis.fetch,
    });
    const controller = new AbortController();
    await api.setMemberName(
      { workspaceId: "w", displayName: "Maya" },
      { signal: controller.signal },
    );
    expect(signal).toBe(controller.signal);
  });
});

type Exact<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? true
    : false
  : false;
type Fits<A, B> = [A] extends [B] ? true : false;

// The result types hold exactly the fields of the subgraph's descriptors.
const checks: [
  Exact<Client.IssueRow, SourceOf<typeof Contract.IssueRow>>,
  Fits<SourceOf<typeof Contract.IssueRow>, Client.IssueRow>,
  Exact<Client.IssueGroup, SourceOf<typeof Contract.IssueGroup>>,
  Exact<Client.IssuePage, SourceOf<typeof Contract.IssuePage>>,
  Exact<Client.SearchHit, SourceOf<typeof Contract.SearchHit>>,
  Fits<SourceOf<typeof Contract.SearchHit>, Client.SearchHit>,
  Exact<Client.RefResult, SourceOf<typeof Contract.RefResult>>,
  Fits<SourceOf<typeof Contract.RefResult>, Client.RefResult>,
  Exact<Client.IndexStatus, SourceOf<typeof Contract.IndexStatus>>,
  Exact<Client.ChangeBatch, SourceOf<typeof Contract.ChangeBatch>>,
  Exact<Client.RelationRow, SourceOf<typeof Contract.RelationRow>>,
  Exact<Client.IssueQuery, InputOf<typeof Contract.IssueQuery>>,
] = [true, true, true, true, true, true, true, true, true, true, true, true];

describe("the index API's types", () => {
  it("hold the fields of the schema descriptors", () => {
    expect(checks.every(Boolean)).toBe(true);
  });
});

function statusFetch(cursors: string[]) {
  const sent: {
    url: string;
    body: { query: string; variables: Record<string, unknown> };
    auth: string | null;
  }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(
      init.body as string,
    ) as (typeof sent)[number]["body"];
    sent.push({
      url,
      body,
      auth: new Headers(init.headers).get("authorization"),
    });
    const cursor = cursors.shift() ?? "c-last";
    return new Response(
      JSON.stringify({
        data: {
          indexStatus: {
            state: "READY",
            indexed: 1,
            total: 1,
            cursor,
            error: null,
          },
        },
      }),
    );
  }) as unknown as typeof fetch;
  return { fetchFn, sent };
}

describe("the change feed", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("rechecks a browser list if an offline edit reached the index before the first poll", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", undefined);
    const api = graphqlIndexApi({
      origin: "https://team.example",
      token: () => Promise.resolve("tok"),
      refreshOnSubscribe: true,
      fetch: statusFetch(["15", "15", "15"]).fetchFn,
    });
    const batches: ChangeBatch[] = [];
    const stop = api.watchChanges({ workspaceId: "workspace-1" }, (batch) =>
      batches.push(batch),
    );
    await vi.advanceTimersByTimeAsync(9000);
    stop();
    expect(batches).toEqual([{ cursor: "15", changes: [], reset: true }]);
  });

  it("refreshes on the first successful poll after a failed read even if the drive is quiet", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", undefined);
    const { fetchFn } = statusFetch(["last", "last"]);
    const api = graphqlIndexApi({
      origin: "http://127.0.0.1:4001",
      token: () => Promise.resolve("tok"),
      fetch: vi.fn(fetchFn).mockResolvedValueOnce(
        Response.json({
          errors: [
            {
              message: "Still indexing",
              extensions: { code: "NOT_FOUND", kind: "workspace" },
            },
          ],
        }),
      ),
    });
    const batches: ChangeBatch[] = [];
    const stop = api.watchChanges({ workspaceId: "workspace-1" }, (b) =>
      batches.push(b),
    );
    await vi.advanceTimersByTimeAsync(3000);
    stop();
    expect(batches).toEqual([{ cursor: "last", changes: [], reset: true }]);
  });

  it("rechecks after reconnecting when a subscription failed before its first cursor", async () => {
    vi.useFakeTimers();
    const sockets: Socket[] = [];
    class Socket {
      constructor() {
        sockets.push(this);
      }
      send() {}
      close() {
        this.onclose?.();
      }
      onclose?: () => void;
      onmessage?: (event: { data: string }) => void;
      receive(type: string) {
        this.onmessage?.({ data: JSON.stringify({ type }) });
      }
    }
    vi.stubGlobal("WebSocket", Socket);
    const api = graphqlIndexApi({
      origin: "https://team.example",
      token: () => Promise.resolve("tok"),
      fetch: statusFetch([]).fetchFn,
    });
    const batches: ChangeBatch[] = [];
    const stop = api.watchChanges({ workspaceId: "workspace-1" }, (b) =>
      batches.push(b),
    );
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].receive("connection_ack");
    expect(batches).toEqual([]);
    sockets[0].receive("error");
    expect(batches).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    sockets[1].receive("connection_ack");
    stop();
    expect(batches).toEqual([
      { cursor: "", changes: [], reset: true },
      { cursor: "", changes: [], reset: true },
    ]);
  });

  // AC 06-38
  it("falls back to polling indexStatus every second locally and reports a new cursor as a reset", async () => {
    vi.useFakeTimers();
    const { fetchFn, sent } = statusFetch(["c1", "c1", "c2"]);
    const api = graphqlIndexApi({
      origin: "http://127.0.0.1:4001",
      token: async () => "tok",
      fetch: fetchFn,
    });
    const batches: ChangeBatch[] = [];
    const stop = api.watchChanges({ workspaceId: "workspace-1" }, (b) =>
      batches.push(b),
    );
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(batches).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(batches).toEqual([{ cursor: "c2", changes: [], reset: true }]);
    stop();
    expect(sent[0]).toMatchObject({
      url: "http://127.0.0.1:4001/graphql/issueyard",
      auth: "Bearer tok",
    });
    expect(sent[0].body.variables).toEqual({ workspaceId: "workspace-1" });
  });

  it("polls a hosted Switchboard every 3 seconds", async () => {
    vi.useFakeTimers();
    const { fetchFn, sent } = statusFetch([]);
    const api = graphqlIndexApi({
      origin: "https://team.example",
      token: async () => undefined,
      fetch: fetchFn,
    });
    const stop = api.watchChanges({ workspaceId: "workspace-1" }, () => {});
    await vi.advanceTimersByTimeAsync(2500);
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(600);
    expect(sent).toHaveLength(1);
    expect(sent[0].auth).toBeNull();
    stop();
  });

  it("keeps a GraphQL error's extensions beside its code", async () => {
    const api = graphqlIndexApi({
      origin: "http://127.0.0.1:1",
      token: async () => undefined,
      fetch: async () =>
        Response.json({
          errors: [
            {
              message: "no",
              extensions: { code: "NOT_FOUND", kind: "workspace" },
            },
          ],
        }),
    });
    await expect(
      api.resolveRef({ workspaceId: "w", ref: "IY-1" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      extensions: { kind: "workspace" },
    });
  });

  it("asks nothing for an empty list of ids", async () => {
    const fetch = vi.fn();
    const api = graphqlIndexApi({
      origin: "http://x",
      token: async () => undefined,
      fetch,
    });
    expect(
      await api.issueChildren({ workspaceId: "w", parentIds: [] }),
    ).toEqual([]);
    expect(
      await api.issueRelations({ workspaceId: "w", issueIds: [] }),
    ).toEqual([]);
    expect(await api.issuesByIds({ workspaceId: "w", ids: [] })).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
