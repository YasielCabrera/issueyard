import { projectSubgraphGraphQL, readSubgraphProtocol } from "document-model";
import {
  buildASTSchema,
  Kind,
  parse,
  print,
  validate,
  type DocumentNode,
} from "graphql";
import { describe, expect, it, vi } from "vitest";
import { TicketLandiaSubgraph } from "../../subgraphs/ticket-landia/index.js";
import {
  graphqlIndexApi,
  INDEX_OPERATIONS,
  IndexApiError,
} from "../../ui/lib/index-api.js";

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
