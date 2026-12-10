import { describe, expect, it, vi } from "vitest";
import { clearWindowStore } from "./desktop-backup.js";

/** An IndexedDB with these databases, which records what it deletes. */
function fakeIdb(names: string[]) {
  const deleted: string[] = [];
  return {
    deleted,
    idb: {
      databases: () => Promise.resolve(names.map((name) => ({ name }))),
      deleteDatabase: (name: string) => {
        deleted.push(name);
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => {
          request.onsuccess?.({} as Event);
        });
        return request;
      },
    },
  };
}

describe("clearing the window's copy of the documents", () => {
  // AC 15-28
  it("asks Connect's worker to clear its storage", async () => {
    const clearStorage = vi.fn(() => Promise.resolve());
    const { idb, deleted } = fakeIdb(["connect-reactor"]);
    await clearWindowStore(
      { kind: "worker", adminClient: { clearStorage } },
      idb,
    );
    expect(clearStorage).toHaveBeenCalledOnce();
    expect(deleted).toEqual([]);
  });

  // AC 15-28
  it("closes an in-page reactor and deletes its stores, keeping the Renown keys and Connect's backups", async () => {
    const close = vi.fn(() => Promise.resolve());
    const { idb, deleted } = fakeIdb([
      "/pglite/connect-reactor",
      "connect-relational-pglite",
      "ph-pglite-backup::connect-reactor",
      "renown-keys",
    ]);
    await clearWindowStore(
      { kind: "browser", reactorModule: { pg: { close } } },
      idb,
    );
    expect(close).toHaveBeenCalledOnce();
    expect(deleted).toEqual([
      "/pglite/connect-reactor",
      "connect-relational-pglite",
    ]);
  });

  // AC 15-28
  it("leaves the stores alone in a window that reads through the Switchboard", async () => {
    const { idb, deleted } = fakeIdb([
      "/pglite/connect-reactor",
      "connect-relational-pglite",
    ]);
    await clearWindowStore(undefined, idb);
    expect(deleted).toEqual([]);
  });
});
