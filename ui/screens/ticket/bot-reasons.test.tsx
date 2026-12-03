// @vitest-environment happy-dom
// The ticket's timeline words the bot's rules (05 "Sub-tickets", "Activity
// timeline"): a parent cleared for a loop or for depth, and the automatic
// archive. A `reason` on anyone else's operation is ignored.
import { cleanup, screen, within } from "@testing-library/react";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { TicketAction, TicketDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  BOT,
  project,
  signed,
  ticket,
  workspace,
} from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";

/** `action` signed by the workspace's bot, whose app key workspace() names. */
function byBot<A>(action: A): A {
  const withSigner = signed(action, BOT) as A & {
    context: { signer: { app: { key: string } } };
  };
  withSigner.context.signer.app.key = "did:key:bot";
  return withSigner;
}

function run(
  document: TicketDocument,
  steps: [TicketAction, "bot" | string][],
) {
  return steps.reduce(
    (d, [action, who]) =>
      Ticket.reducer(d, who === "bot" ? byBot(action) : signed(action, who)),
    document,
  );
}

const parent = (parentId: string | null, reason?: string) =>
  Ticket.actions.setParent({
    parentId,
    at: AT,
    ...(reason ? { reason } : {}),
  } as never);

async function timeline() {
  return within(
    await screen.findByRole("region", { name: t("ticket.activity.title") }),
  )
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

describe("the bot's reasons in the ticket's timeline", () => {
  // The screen half of 05 criterion 8, whose sync half
  // tests/sync/parent-loop.test.ts claims.
  it("says a parent was removed for a loop or for depth, and that an archive was automatic", async () => {
    const tl = project({ key: "TL" });
    const base = ticket({ projectId: tl.header.id, number: 7 });
    const document = run(base, [
      [parent("tk-a"), ALICE],
      [parent(null, "LOOP"), "bot"],
      [parent("tk-b"), ALICE],
      [parent(null, "DEPTH"), "bot"],
      [
        Ticket.actions.setStatus({
          statusId: "tl-done",
          sortKey: "a1",
          at: AT,
        }),
        ALICE,
      ],
      [
        Ticket.actions.archive({ reason: "AUTO_ARCHIVE", at: AT } as never),
        "bot",
      ],
    ]);
    renderTicket({
      ticket: document,
      projects: [tl],
      workspace: workspace(),
    });
    const rows = await timeline();
    const system = t("ticket.actor.system");
    expect(rows).toContainEqual(
      expect.stringContaining(
        `${system} · Parent removed: it would have made a loop`,
      ),
    );
    expect(rows).toContainEqual(
      expect.stringContaining(`${system} · Parent removed: more than 8 levels`),
    );
    expect(rows).toContainEqual(
      expect.stringContaining(
        `${system} · Archived automatically after 28 days in Done`,
      ),
    );
  });

  it("ignores a reason on a member's operation", async () => {
    const tl = project({ key: "TL" });
    const document = run(ticket({ projectId: tl.header.id, number: 8 }), [
      [parent("tk-a"), ALICE],
      [parent(null, "LOOP"), BOB],
    ]);
    renderTicket({ ticket: document, projects: [tl], workspace: workspace() });
    const rows = (await timeline()).join("\n");
    expect(rows).not.toContain("Parent removed");
    expect(rows).toContain(t("ticket.activity.cleared", { field: "parent" }));
  });
});
