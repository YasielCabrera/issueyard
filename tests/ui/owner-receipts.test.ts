// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { pendingStore } from "../../ui/lib/owner-receipts.js";

const north = {
  origin: "https://owner.example",
  appKey: "key",
  workspaceId: "north",
  driveId: "n",
  name: "North",
  slug: "north",
};
const south = { ...north, driveId: "s", workspaceId: "south", name: "South" };
const alice = () => pendingStore("alice", north);
const page = (id: string, denied = false, cursor?: string) =>
  Response.json({
    data: {
      documentOperations: {
        items: [
          {
            action: { id },
            skip: 1,
            deniedReason: denied ? "Not a member" : null,
            error: null,
          },
        ],
        cursor,
        hasNextPage: !!cursor,
      },
    },
  });
const signal = () => new AbortController().signal;
afterEach(() => localStorage.clear());

it("uses the last outcome after replay and keeps refused content for review", async () => {
  const store = alice();
  store.record("issue", "edit", "title", { title: "Restore me" });
  const read = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(page("edit", false, "next"))
    .mockResolvedValueOnce(page("edit", true));
  const result = await store.refresh("token", signal(), read);
  expect(result.rejected.map((r) => r.actionId)).toEqual(["edit"]);
  expect(alice().entries()).toMatchObject([
    { refused: true, input: { title: "Restore me" } },
  ]);
  expect(read).toHaveBeenCalledTimes(2);
  expect(
    (
      await store.refresh("token", signal(), () =>
        Promise.resolve(page("edit")),
      )
    ).pending,
  ).toEqual([]);
});
it("does not confirm a partial history or a cancelled session", async () => {
  const store = alice();
  store.record("issue", "edit", "title");
  await expect(
    store.refresh("token", signal(), () =>
      Promise.resolve(page("edit", false, "repeat")),
    ),
  ).rejects.toThrow("incomplete");
  const cancel = new AbortController();
  await expect(
    store.refresh("token", cancel.signal, () => {
      cancel.abort();
      return Promise.resolve(page("edit"));
    }),
  ).rejects.toThrow();
  expect(store.entries()).toHaveLength(1);
});
it("keeps other accounts and drives isolated, even with the same issue key", async () => {
  const store = alice();
  store.record("issue", "edit", "APP-1");
  pendingStore("bob", north).record("issue", "edit", "APP-1");
  pendingStore("alice", south).record("other", "edit", "APP-1");
  await store.refresh("token", signal(), () => Promise.resolve(page("edit")));
  expect(store.entries()).toHaveLength(0);
  expect(pendingStore("bob", north).entries()).toHaveLength(1);
  expect(pendingStore("alice", south).entries()).toHaveLength(1);
});
it("keeps an edit the server can't answer for without holding back the others", async () => {
  const store = alice();
  store.record("deleted", "first", "title");
  store.record("issue", "second", "title");
  const read = vi.fn<typeof fetch>((_, init) =>
    Promise.resolve(
      (init!.body as string).includes('"id":"deleted"')
        ? Response.json({ errors: [{ message: "Document not found" }] })
        : page("second"),
    ),
  );
  const { pending } = await store.refresh("token", signal(), read);
  expect(pending.map((p) => p.actionId)).toEqual(["first"]);
});
