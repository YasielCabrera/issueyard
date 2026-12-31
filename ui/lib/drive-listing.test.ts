import { afterEach, expect, it, vi } from "vitest";
import { watchDriveFiles } from "./drive-listing.js";

type Options = Parameters<typeof watchDriveFiles>[0];
type Subscriber = Parameters<Options["client"]["subscribe"]>[1];

function graph(incremental = true, unread: string[] = []) {
  vi.useFakeTimers();
  const edge = (id: string, parent = "one", documentType?: string) => ({
    sourceId: parent,
    targetId: id,
    relationshipType: documentType ? "drive/child" : "child",
    metadata: documentType ? { documentType } : undefined,
  });
  const types = new Map<string, string>([
    ["org", "issueyard/workspace"],
    ["a", "issueyard/issue"],
  ]);
  const links = [
    { ...edge("watched"), relationshipType: "watches" },
    edge("org", "one", "issueyard/workspace"),
    ...["a", ...unread].map((id) => edge(id)),
  ];
  let notify!: Subscriber;
  const outgoing = vi.fn(() => {
    const selected = links.filter((e) => e.sourceId === "one");
    return Promise.resolve({
      results: selected.slice(0, 1),
      next: () => Promise.resolve({ results: selected.slice(1) }),
    });
  });
  const incoming = vi.fn((id: string) =>
    Promise.resolve({
      results: links.filter((e) => e.targetId === id),
    }),
  );
  const getDocuments = vi.fn((ids: string[], _refetch?: boolean) =>
    Promise.resolve(
      ids.flatMap((id) => {
        const documentType = types.get(id);
        return documentType ? [{ header: { id, documentType } }] : [];
      }),
    ),
  );
  const unsubscribe = vi.fn();
  const publish = vi.fn<Options["publish"]>();
  const watch = watchDriveFiles({
    client: {
      getOutgoingRelationshipEdges: outgoing,
      getIncomingRelationshipEdges: incoming,
      subscribe: (_, cb) => {
        notify = cb;
        return unsubscribe;
      },
    },
    driveId: "one",
    getDocuments,
    incremental,
    publish,
  });
  const signal = (id: string, type = "child_added") =>
    notify({ type, documents: [], context: { parentId: "one", childId: id } });
  const ids = () => publish.mock.lastCall?.[0].map((x) => x.id);
  return {
    ...watch,
    notify,
    edge,
    types,
    links,
    signal,
    ids,
    outgoing,
    incoming,
    getDocuments,
    unsubscribe,
    publish,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

it("batches repeated hints, verifies each new child and reconciles all pages after a burst", async () => {
  const drive = graph();
  await vi.advanceTimersByTimeAsync(0);
  expect(drive.publish.mock.lastCall?.[0]).toMatchObject([
    { id: "a", documentType: "issueyard/issue" },
    { id: "org", documentType: "issueyard/workspace" },
  ]);
  drive.links.push(drive.edge("b"), drive.edge("private", "two"));
  drive.types.set("b", "issueyard/issue");
  drive.types.set("private", "issueyard/issue");
  for (let i = 0; i < 40; i++) drive.signal("b");
  drive.signal("private");
  await vi.advanceTimersByTimeAsync(600);
  expect(drive.outgoing).toHaveBeenCalledTimes(1);
  expect(drive.ids()).toEqual(["a", "b", "org"]);
  expect(drive.getDocuments.mock.calls.map(([ids]) => ids)).toEqual([
    ["org", "a"],
    ["b"],
  ]);
  expect(drive.incoming.mock.calls.filter(([id]) => id === "b")).toHaveLength(
    1,
  );
  // Also discover a relationship whose event was missed.
  drive.links.push(drive.edge("c"));
  drive.types.set("c", "issueyard/issue");
  await vi.advanceTimersByTimeAsync(5000);
  expect(drive.ids()).toEqual(["a", "b", "c", "org"]);
  expect(drive.outgoing).toHaveBeenCalledTimes(2);
  drive.stop();
});

it("discards completed reads from a previous drive, even during a retry", async () => {
  const drive = graph();
  await vi.advanceTimersByTimeAsync(0);
  drive.links.push(drive.edge("delayed"));
  drive.signal("delayed");
  await vi.advanceTimersByTimeAsync(650);
  expect(drive.ids()).toEqual(["a", "org"]);
  drive.types.set("delayed", "issueyard/issue");
  drive.stop();
  await vi.advanceTimersByTimeAsync(10000);
  expect(drive.publish).toHaveBeenCalledTimes(1);
  expect(drive.unsubscribe).toHaveBeenCalledOnce();
});

it("rechecks the whole drive immediately after removal and refuses an ambiguous root", async () => {
  const drive = graph();
  await vi.advanceTimersByTimeAsync(0);
  drive.links.pop();
  drive.signal("a", "child_removed");
  await vi.advanceTimersByTimeAsync(0);
  expect(drive.ids()).toEqual(["org"]);
  drive.links.push(drive.edge("org", "two"));
  drive.reload();
  await vi.advanceTimersByTimeAsync(0);
  expect(drive.ids()).toEqual([]);
  drive.stop();
});

it("keeps desktop's immediate outgoing relationship lookup", async () => {
  const drive = graph(false);
  await vi.advanceTimersByTimeAsync(0);
  drive.links.push(drive.edge("b"));
  drive.types.set("b", "issueyard/issue");
  drive.signal("b");
  await vi.advanceTimersByTimeAsync(0);
  expect(drive.ids()).toEqual(["a", "b", "org"]);
  expect(drive.outgoing).toHaveBeenCalledTimes(2);
  drive.stop();
});

it("shows a desktop the readable documents and reads a failed one again", async () => {
  const drive = graph(false, ["broken"]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(drive.ids()).toEqual(["a", "org"]);
  expect(drive.getDocuments).toHaveBeenLastCalledWith(["broken"], true);
  drive.types.set("broken", "issueyard/issue");
  await vi.advanceTimersByTimeAsync(4000);
  expect(drive.ids()).toEqual(["a", "broken", "org"]);
  drive.stop();
});

it("keeps a browser waiting until every document of the first sync is here", async () => {
  const drive = graph(true, ["late"]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(drive.publish).not.toHaveBeenCalled();
  drive.types.set("late", "issueyard/issue");
  await vi.advanceTimersByTimeAsync(4000);
  expect(drive.ids()).toEqual(["a", "late", "org"]);
  drive.stop();
});
