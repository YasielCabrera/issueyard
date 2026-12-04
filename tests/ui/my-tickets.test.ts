// My tickets (06 "Where tickets are listed"): each tab's fixed filter, as the
// screen builds its query, run through the index reads over a seeded index.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it } from "vitest";
import { TicketIndex, type DB } from "../../processors/ticket-index/index.js";
import * as reads from "../../subgraphs/ticket-landia/reads.js";
import { documents } from "../harness/operations/documents.js";
import { ALICE } from "../harness/operations/fixtures.js";
import { buildQuery } from "../../ui/screens/views/model/query.js";
import { myTicketsTabs } from "../../ui/screens/views/screens.js";

const BOB = {
  address: "0x00000000000000000000000000000000000000b2",
  appKey: "did:key:bob",
};
const ME = { address: ALICE, appKey: "did:key:alice" };

let db: IRelationalDb | undefined;
afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

describe("My tickets", () => {
  // AC 06-2
  it("returns exactly the tickets each tab's fixed filter defines", async () => {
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
      docs.initProject("p1", "TL"),
      docs.initProject("p2", "OPS"),
      // Bob's ticket assigned to me, in another project.
      docs.initTicket("t1", "p2", { signer: BOB }),
      docs.ticketOp("t1", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: ALICE }),
      ),
      docs.assignNumber("t1", 1),
      // Mine, assigned to Bob.
      docs.initTicket("t2", "p1", { signer: ME }),
      docs.ticketOp("t2", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: BOB.address }),
      ),
      docs.assignNumber("t2", 2),
      // Bob's, assigned to Bob: in no tab.
      docs.initTicket("t3", "p1", { signer: BOB }),
      docs.ticketOp("t3", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: BOB.address }),
      ),
      docs.assignNumber("t3", 3),
      // Mine and assigned to me: in both.
      docs.initTicket("t4", "p1", { signer: ME }),
      docs.ticketOp("t4", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: ALICE }),
      ),
      docs.assignNumber("t4", 4),
    ]);
    const scope = await reads.scopeOf(store, "w1", ALICE, () =>
      Promise.resolve({ kind: "all" as const }),
    );
    const tab = async (id: string) => {
      const fixed = myTicketsTabs().find((t) => t.id === id)!;
      const query = buildQuery({
        workspaceId: "w1",
        scope: { kind: "workspace" },
        filterSets: [...fixed.fixedFilters, fixed.base.filters],
        search: "",
        display: fixed.base.display,
        layout: "table",
        now: new Date("2026-06-01T12:00:00Z"),
      });
      const page = await reads.listTickets(store, scope, query, { first: 50 });
      return page.rows
        .map((row) => String(row.key))
        .sort((a, b) => a.localeCompare(b));
    };
    expect(await tab("assigned")).toEqual(["OPS-1", "TL-4"]);
    expect(await tab("created")).toEqual(["TL-2", "TL-4"]);
    // No agent works for anyone before agents arrive (M4), so the tab is empty.
    expect(await tab("agent")).toEqual([]);
  });

  // AC 06-27
  it("includes in Assigned to me the tickets assigned to the viewer's mapped GitHub login", async () => {
    db = createTestRelationalDb();
    const store = await db.createNamespace<DB>(TicketIndex.getNamespace("d"));
    const docs = documents();
    (docs.workspace.members[0] as { githubLogin: string | null }).githubLogin =
      "alice-gh";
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
      docs.initProject("p1", "TL"),
      docs.initTicket("t1", "p1", { signer: BOB }),
      docs.ticketOp("t1", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ githubLogin: "alice-gh" }),
      ),
      docs.assignNumber("t1", 1),
      docs.initTicket("t2", "p1", { signer: BOB }),
      docs.ticketOp("t2", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ githubLogin: "someone-else" }),
      ),
      docs.assignNumber("t2", 2),
    ]);
    const scope = await reads.scopeOf(store, "w1", ALICE, () =>
      Promise.resolve({ kind: "all" as const }),
    );
    const fixed = myTicketsTabs().find((t) => t.id === "assigned")!;
    const query = buildQuery({
      workspaceId: "w1",
      scope: { kind: "workspace" },
      filterSets: [...fixed.fixedFilters, fixed.base.filters],
      search: "",
      display: fixed.base.display,
      layout: "table",
      now: new Date("2026-06-01T12:00:00Z"),
    });
    const page = await reads.listTickets(store, scope, query, { first: 50 });
    expect(page.rows.map((row) => String(row.key))).toEqual(["TL-1"]);
  });
});
