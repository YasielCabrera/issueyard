// @vitest-environment happy-dom
// "Blocked by" from the ticket panel to the board's tint (05 "Relations",
// 06 "Cards"): the relation lands on the blocker, the index marks the
// blocked ticket, and its card is tinted until the blocker is done.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { TicketIndex, type DB } from "../../processors/ticket-index/index.js";
import * as reads from "../../subgraphs/ticket-landia/reads.js";
import { documents } from "../harness/operations/documents.js";
import { ALICE as INDEX_ALICE } from "../harness/operations/fixtures.js";
import type { TicketRow } from "../../ui/lib/index-api.js";
import {
  project,
  ticket,
  workspace as workspaceDocument,
} from "../../ui/screens/testing/documents.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { renderTicket } from "../../ui/screens/testing/ticket-harness.js";
import { t } from "../../ui/strings/index.js";
import { TL, row } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

let db: IRelationalDb | undefined;
beforeAll(() => stubLayout());
afterEach(async () => {
  cleanup();
  resetReactor();
  await db?.destroy();
  db = undefined;
});

/** Adds "Blocked by TL-9" on TL-42 in the panel; returns what was dispatched. */
async function blockInPanel() {
  const tl = project({ key: "TL" });
  const tl42 = ticket({
    projectId: tl.header.id,
    number: 42,
    title: "Blocked one",
  });
  const tl9 = ticket({ projectId: tl.header.id, number: 9, title: "Blocker" });
  const h = renderTicket({
    ticket: tl42,
    tickets: [tl9],
    projects: [tl],
    workspace: workspaceDocument(),
    role: "member",
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: t("ticket.add.relation") }),
  );
  await user.click(
    await screen.findByRole("menuitem", { name: t("ticket.relation.add") }),
  );
  const dialog = await screen.findByRole("dialog");
  await user.click(
    within(dialog).getByRole("button", {
      name: t("ticket.relation.chooseTicket"),
    }),
  );
  await user.click(await screen.findByRole("option", { name: /Blocker/ }));
  await waitFor(() => expect(h.dispatched).toHaveLength(1));
  cleanup();
  return { dispatched: h.dispatched, tl9: tl9.header.id, tl42: tl42.header.id };
}

/** The index of a project holding TL-42 and TL-9, as the Switchboard keeps it. */
async function index() {
  db = createTestRelationalDb();
  const store = await db.createNamespace<DB>(TicketIndex.getNamespace("d"));
  const docs = documents();
  const ticketIndex = new TicketIndex(
    TicketIndex.getNamespace("d"),
    {},
    store,
    "d",
    docs.resolver,
  );
  await ticketIndex.initAndUpgrade();
  await ticketIndex.onOperations([
    docs.initWorkspace(),
    docs.initProject("p1", "TL"),
    docs.initTicket("t42", "p1", { title: "Blocked one" }),
    docs.assignNumber("t42", 42),
    docs.initTicket("t9", "p1", { title: "Blocker" }),
    docs.assignNumber("t9", 9),
  ]);
  const scope = await reads.scopeOf(store, "w1", INDEX_ALICE, () =>
    Promise.resolve({ kind: "all" as const }),
  );
  const blocked = async () =>
    (await reads.ticketsByIds(store, scope, ["t42"]))[0].blocked as boolean;
  return { docs, ticketIndex, blocked };
}

const card = () => screen.getByRole("button", { name: /Blocked one/ });
const tinted = () =>
  card().querySelector("article")!.className.includes("bg-kanban-card-blocked");

describe("a blocked ticket", () => {
  // AC 05-9
  it("stores Blocked by TL-9 on TL-9, and tints TL-42's card until TL-9 is completed or canceled", async () => {
    const panel = await blockInPanel();
    // The relation is written to the blocker, pointing at TL-42.
    expect(panel.dispatched[0]).toMatchObject({
      id: panel.tl9,
      action: {
        type: "ADD_RELATION",
        input: { kind: "BLOCKS", targetTicketId: panel.tl42 },
      },
    });

    const { docs, ticketIndex, blocked } = await index();
    const relate = () =>
      docs.ticketOp("t9", "ADD_RELATION", (s) =>
        s.relations.push({
          id: "r1",
          kind: "BLOCKS",
          targetTicketId: "t42",
          createdAt: "2026-01-01T00:00:00Z",
        }),
      );
    await ticketIndex.onOperations([relate()]);
    const states: boolean[] = [await blocked()];
    await ticketIndex.onOperations([
      docs.ticketOp("t9", "SET_STATUS", (s) => (s.statusId = "done")),
    ]);
    states.push(await blocked());
    await ticketIndex.onOperations([
      docs.ticketOp("t9", "SET_STATUS", (s) => (s.statusId = "todo")),
    ]);
    states.push(await blocked());
    await ticketIndex.onOperations([
      docs.ticketOp("t9", "SET_STATUS", (s) => (s.statusId = "canceled")),
    ]);
    states.push(await blocked());
    expect(states).toEqual([true, false, true, false]);

    // The board shows the index's answer: tinted, then plain once TL-9 is done.
    const api = new FakeIndexApi();
    const blockedRow: TicketRow = row({
      title: "Blocked one",
      key: "TL-42",
      projectId: TL.id,
      blocked: true,
      relationCount: 1,
    });
    api.rows = [blockedRow];
    renderView({ index: api });
    await waitFor(() => expect(tinted()).toBe(true));
    api.rows = [{ ...blockedRow, blocked: false }];
    act(() =>
      api.push({
        cursor: "2",
        changes: [{ kind: "TICKET", id: blockedRow.id }],
        reset: false,
      }),
    );
    await waitFor(() => expect(tinted()).toBe(false));
  });
});
