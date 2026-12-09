// The change feed keeps a day (03 "Index tables"): the index processor
// prunes `index_changes` rows older than 24 hours as it indexes, and a
// subscriber that comes back with a cursor from before the pruned rows is
// told to reload with `reset: true` rather than sent a feed with a hole.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CHANGE_RETENTION_MS,
  TicketIndex,
  type DB,
} from "../../processors/ticket-index/index.js";
import { documents } from "../../tests/harness/operations/documents.js";
import { ALICE } from "../../tests/harness/operations/fixtures.js";
import * as reads from "./reads.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  vi.useRealTimers();
  await db?.destroy();
  db = undefined;
});

describe("indexChanges cursors", () => {
  // AC 18-9
  it("answers reset: true to a cursor older than 24 hours, and not to one inside the day", async () => {
    // Only Date is faked: PGlite and the processor keep their real timers.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T08:00:00.000Z"));
    db = createTestRelationalDb();
    const store = await db.createNamespace<DB>(TicketIndex.getNamespace("d"));
    const docs = documents();
    const index = new TicketIndex(
      TicketIndex.getNamespace("d"),
      {},
      store,
      "d",
      docs.resolver,
    );
    await index.initAndUpgrade();
    await index.onOperations([
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
      docs.initTicket("t1", "p1"),
    ]);
    const scope = await reads.scopeOf(store, "w1", ALICE, () =>
      Promise.resolve({ kind: "all" as const }),
    );
    const dayOld = await reads.newestCursor(store, scope);

    vi.setSystemTime(new Date("2026-12-01T20:00:00.000Z"));
    await index.onOperations([
      docs.ticketOp("t1", "SET_TITLE", (s) => (s.title = "Evening")),
    ]);
    const halfDay = await reads.newestCursor(store, scope);

    // A little over a day after the first changes, the next indexed
    // operation prunes them.
    vi.setSystemTime(
      new Date(
        Date.parse("2026-12-01T08:00:00.000Z") + CHANGE_RETENTION_MS + 60_000,
      ),
    );
    await index.onOperations([
      docs.ticketOp("t1", "SET_TITLE", (s) => (s.title = "Next morning")),
    ]);

    const stale = await reads.changesAfter(store, scope, dayOld);
    expect(stale.reset).toBe(true);
    const fresh = await reads.changesAfter(store, scope, halfDay);
    expect(fresh).toMatchObject({
      reset: false,
      changes: [{ kind: "TICKET", id: "t1", projectId: "p1" }],
    });
  });
});
