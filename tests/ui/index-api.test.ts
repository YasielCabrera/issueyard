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
import { TicketLandiaSubgraph } from "../../subgraphs/ticket-landia/index.js";
import type * as Contract from "../../subgraphs/ticket-landia/schema.js";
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
  const read = readSubgraphProtocol(TicketLandiaSubgraph);
  if (read.kind !== "code-first") throw new Error(`${read.kind} subgraph`);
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
    expect(url).toBe("http://127.0.0.1:7879/graphql/ticket-landia");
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
});

type Exact<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? true
    : false
  : false;
type Fits<A, B> = [A] extends [B] ? true : false;

// The result types hold exactly the fields of the subgraph's descriptors.
const checks: [
  Exact<Client.TicketRow, SourceOf<typeof Contract.TicketRow>>,
  Fits<SourceOf<typeof Contract.TicketRow>, Client.TicketRow>,
  Exact<Client.TicketGroup, SourceOf<typeof Contract.TicketGroup>>,
  Exact<Client.TicketPage, SourceOf<typeof Contract.TicketPage>>,
  Exact<Client.SearchHit, SourceOf<typeof Contract.SearchHit>>,
  Fits<SourceOf<typeof Contract.SearchHit>, Client.SearchHit>,
  Exact<Client.RefResult, SourceOf<typeof Contract.RefResult>>,
  Fits<SourceOf<typeof Contract.RefResult>, Client.RefResult>,
  Exact<Client.IndexStatus, SourceOf<typeof Contract.IndexStatus>>,
  Exact<Client.ChangeBatch, SourceOf<typeof Contract.ChangeBatch>>,
  Exact<Client.RelationRow, SourceOf<typeof Contract.RelationRow>>,
  Exact<Client.TicketQuery, InputOf<typeof Contract.TicketQuery>>,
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
  afterEach(() => vi.useRealTimers());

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
      url: "http://127.0.0.1:4001/graphql/ticket-landia",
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
      api.resolveRef({ workspaceId: "w", ref: "TL-1" }),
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
      await api.ticketChildren({ workspaceId: "w", parentIds: [] }),
    ).toEqual([]);
    expect(
      await api.ticketRelations({ workspaceId: "w", ticketIds: [] }),
    ).toEqual([]);
    expect(await api.ticketsByIds({ workspaceId: "w", ids: [] })).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
