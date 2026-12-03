// @vitest-environment happy-dom
// 05 "Autosave and conflicts": description edits made offline on two
// machines merge to one text, and the losing edit is offered back to its
// author through the banner and "changes that didn't apply". The history is
// the one tests/sync/description-conflict.test.ts proves: the author's edit
// is stored twice, applied first and then re-run with StaleRevision.
import { cleanup, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TicketDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  project,
  signed,
  ticket,
  workspace,
} from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";
import { journal, matchFailures } from "./journal.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
beforeEach(() => journal.reset());
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";
const edit = (description: string, revisionId: string) =>
  Ticket.actions.setDescription({
    description,
    expectedRevisionId: "rev-1",
    revisionId,
    at: AT,
  });

/** The author's copy after the merge: their edit applied, then re-run and refused. */
function merged(base: TicketDocument) {
  const mine = edit("Alice's notes: ship on Friday.", "rev-alice");
  const theirs = edit("Bob's notes: ship on Monday.", "rev-bob");
  const applied = Ticket.reducer(base, signed(mine, ALICE));
  const rerun = Ticket.reducer(
    Ticket.reducer(base, signed(theirs, BOB)),
    signed(mine, ALICE),
  );
  const [init, first] = applied.operations.global;
  const [, other, refused] = rerun.operations.global;
  expect(first.error).toBeFalsy();
  expect(refused.error).toBeTruthy();
  const document: TicketDocument = {
    ...rerun,
    operations: {
      ...rerun.operations,
      global: [init, first, other, refused],
    },
  };
  return { document, mine };
}

describe("a description edit that lost the merge", () => {
  it("is matched by its last record only", () => {
    const tl = project({ key: "TL" });
    const { document, mine } = merged(
      ticket({ projectId: tl.header.id, number: 4 }),
    );
    journal.record(document.header.id, [mine]);
    const [init, first, other, refused] = document.operations.global;
    expect(matchFailures([init, first, other, refused])).toEqual([
      { actionId: mine.id, code: "STALE_REVISION" },
    ]);
    // Refused first and applied on the re-run is no failure.
    expect(matchFailures([init, refused, other, first])).toEqual([]);
  });

  it("is offered back to its author through the banner and the pill, and Keep mine applies their text", async () => {
    const tl = project({ key: "TL" });
    const { document, mine } = merged(
      ticket({ projectId: tl.header.id, number: 4 }),
    );
    // The author's screen journaled the edit when they made it offline.
    journal.record(document.header.id, [mine]);
    const h = renderTicket({
      ticket: document,
      projects: [tl],
      workspace: workspace(),
      me: ALICE,
    });
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain(t("ticket.description.conflict"));
    expect(
      (
        screen.getByLabelText(
          t("ticket.description.label"),
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("Bob's notes: ship on Monday.");
    expect(
      screen.getByRole("button", {
        name: t("ticket.unapplied.count", { count: 1 }),
      }),
    ).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", { name: t("ticket.description.keepMine") }),
    );
    expect(h.ticket().state.global.description).toBe(
      "Alice's notes: ship on Friday.",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: t("ticket.unapplied.count", { count: 1 }),
      }),
    ).toBeNull();
  });

  it("is dropped by Reload, which keeps the merged text", async () => {
    const tl = project({ key: "TL" });
    const { document, mine } = merged(
      ticket({ projectId: tl.header.id, number: 5 }),
    );
    journal.record(document.header.id, [mine]);
    const h = renderTicket({
      ticket: document,
      projects: [tl],
      workspace: workspace(),
      me: ALICE,
    });
    await screen.findByRole("alert");
    await userEvent.click(
      screen.getByRole("button", { name: t("ticket.description.reload") }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(h.ticket().state.global.description).toBe(
      "Bob's notes: ship on Monday.",
    );
    expect(journal.unapplied(document.header.id)).toEqual([]);
  });
});
