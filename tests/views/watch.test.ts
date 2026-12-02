import {
  createHttpIndexClient,
  IndexError,
  type ChangeBatch,
} from "../../ui/lib/index-client.js";

function fakeFetch(cursors: string[]) {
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

describe("the index client", () => {
  afterEach(() => vi.useRealTimers());

  // AC 06-38
  it("falls back to polling indexStatus every second locally and reports a new cursor as a reset", async () => {
    vi.useFakeTimers();
    const { fetchFn, sent } = fakeFetch(["c1", "c1", "c2"]);
    const client = createHttpIndexClient({
      origin: "http://127.0.0.1:4001",
      token: async () => "tok",
      fetchFn,
    });
    const batches: ChangeBatch[] = [];
    const stop = client.watchChanges("workspace-1", (b) => batches.push(b));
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
    const { fetchFn, sent } = fakeFetch([]);
    const client = createHttpIndexClient({
      origin: "https://team.example",
      token: async () => undefined,
      fetchFn,
    });
    const stop = client.watchChanges("workspace-1", () => undefined);
    await vi.advanceTimersByTimeAsync(2500);
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(600);
    expect(sent).toHaveLength(1);
    expect(sent[0].auth).toBeNull();
    stop();
  });

  it("turns a GraphQL error into its catalog code", async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({
          errors: [
            {
              message: "no",
              extensions: { code: "NOT_FOUND", kind: "workspace" },
            },
          ],
        }),
      )) as unknown as typeof fetch;
    const client = createHttpIndexClient({
      origin: "http://127.0.0.1:1",
      token: async () => undefined,
      fetchFn,
    });
    await expect(client.resolveRef("w", "TL-1")).rejects.toBeInstanceOf(
      IndexError,
    );
    await expect(client.resolveRef("w", "TL-1")).rejects.toMatchObject({
      code: "NOT_FOUND",
      extensions: { kind: "workspace" },
    });
  });
});
