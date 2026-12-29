import { ReactorSubgraph } from "@powerhousedao/reactor-api";
import { expect, it, vi } from "vitest";

function group(documentId: string, first: number, count = 1, scope = "global") {
  return {
    id: "operation-" + first,
    documentId,
    jobId: "job-" + first,
    branch: "main",
    jobDependencies: [] as string[],
    executed: vi.fn(),
    scopes: [scope],
    operations: Array.from({ length: count }, (_, i) => ({
      context: { ordinal: first + i, documentId, scope },
      operation: {
        index: i,
        hash: String(first + i),
        skip: 0,
        timestampUtcMs: "1",
        action: {
          id: String(first + i),
          type: "EDIT",
          scope,
          input: {},
          timestampUtcMs: "1",
        },
      },
    })),
  };
}
type Group = ReturnType<typeof group>;
type Page = {
  envelopes: {
    key: string;
    dependsOn?: string[];
    operations: { context: { ordinal: number } }[];
  }[];
  deadLetters: { documentId: string }[];
  hasMore: boolean;
};
const ordinals = (page: Page) =>
  page.envelopes.flatMap((e) => e.operations.map((op) => op.context.ordinal));

const range = (first: number, count: number) =>
  Array.from({ length: count }, (_, i) => first + i);

/** Exercise the actual patched Powerhouse resolver with an in-memory remote. */
function connect(items: Group[], letters: Group[] = []) {
  const address = "0xalice";
  const outbox = {
    items,
    remove(...done: Group[]) {
      this.items = this.items.filter((item) => !done.includes(item));
    },
  };
  const remote = {
    channel: {
      outbox,
      deadLetter: { items: letters },
      inbox: { ackOrdinal: 0 },
      notePoll: vi.fn(),
    },
    meta: {
      collectionId: { driveId: "drive" },
      options: { boundAddress: address },
    },
  };
  const hidden = new Set<string>();
  const read = vi.fn((id: string) => Promise.resolve(() => !hidden.has(id)));
  const graph = new ReactorSubgraph({
    syncServingGate: { scopePredicateById: read },
    syncManager: {
      getById: () => remote,
      localManifest: () => ({ revision: 1 }),
    },
    authorizationService: {
      isSupremeAdmin: () => false,
      canRead: (_id: string, user?: string) =>
        Promise.resolve(user === address),
    },
  } as unknown as ConstructorParameters<typeof ReactorSubgraph>[0]);
  const poll = graph.resolvers.Query!.pollSyncEnvelopes as unknown as (
    root: null,
    args: { channelId: string; outboxAck: number; outboxLatest: number },
    ctx: { user: { address: string } },
  ) => Promise<Page>;
  return {
    read,
    hidden,
    outbox,
    request: (ack = 0, latest = ack) =>
      poll(
        null,
        { channelId: "channel", outboxAck: ack, outboxLatest: latest },
        { user: { address } },
      ),
  };
}

it("serves the lowest ordinals first, resends a lost page and keeps the dependency chain", async () => {
  const first = group("large", 1, 175);
  const second = group("child", 176, 25);
  second.jobDependencies.push(first.jobId);
  const rest = Array.from({ length: 50 }, (_, i) => group("doc-" + i, 201 + i));
  const { request } = connect([...rest.reverse(), second, first]);
  const page = await request();
  expect(ordinals(page)).toEqual(range(1, 100));
  expect(page.hasMore).toBe(true);
  const next = await request(0, 100);
  expect(ordinals(next)).toEqual(range(101, 100));
  expect(next.envelopes[0].dependsOn).toEqual([page.envelopes.at(-1)!.key]);
  expect(next.envelopes.at(-2)!.key).toBe(first.jobId);
  expect(next.envelopes.at(-1)!.dependsOn).toEqual([first.jobId]);
  expect(ordinals(await request())).toEqual(ordinals(page));
  const last = await request(200);
  expect(ordinals(last)).toEqual(range(201, 50));
  expect(last.hasMore).toBe(false);
  expect(first.executed).toHaveBeenCalledOnce();
  expect(second.executed).toHaveBeenCalledOnce();
});

it("keeps a document's grants on one page", async () => {
  const before = group("before", 1, 95);
  const grants = group("issue", 96, 10, "auth");
  const { request } = connect([before, grants, group("after", 106)]);
  expect(ordinals(await request())).toEqual(range(1, 105));
  expect(ordinals(await request(105))).toEqual([106]);
});

it("points a job at the last part sent when the job it depends on is cut", async () => {
  const drive = group("drive", 1, 60);
  drive.operations.at(-1)!.context.ordinal = 400;
  const grants = group("drive", 60, 5, "auth");
  grants.jobDependencies.push(drive.jobId);
  const { request } = connect([drive, grants, group("other", 70, 90)]);
  const { envelopes } = await request();
  const part = envelopes.findLast((e) => e.key.startsWith(drive.jobId))!;
  expect(part.key).not.toBe(drive.jobId);
  expect(envelopes.find((e) => e.key === grants.jobId)!.dependsOn).toEqual([
    part.key,
  ]);
});

it("holds unreadable history and dead letters without consuming them", async () => {
  const denied = group("private", 1, 105);
  const { request, hidden } = connect(
    [denied, group("shared", 106, 50)],
    [group("private", 200), group("shared", 201)],
  );
  hidden.add("private");
  const page = await request();
  expect(ordinals(page)).toEqual(range(106, 50));
  expect(page.deadLetters.map((d) => d.documentId)).toEqual(["shared"]);
  expect(denied.executed).not.toHaveBeenCalled();
  hidden.clear();
  expect(ordinals(await request(155))).toEqual(range(1, 100));
});
