// @vitest-environment happy-dom
// 03 "Ticket": `createdBy` and `createdAt` on INIT_TICKET are the bot's
// import overrides. On a member's INIT_TICKET the detail view and the
// activity name the signer and the operation's time instead.
import { cleanup, screen, within } from "@testing-library/react";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { TicketDocument } from "../../lib/workspace.js";
import { formatRelative, t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  BOT,
  project,
  signed,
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

const SIGNED_AT = "2026-12-01T10:00:00.000Z";
const CLAIMED_AT = "2020-01-01T00:00:00.000Z";
const NOW = new Date("2026-12-01T13:00:00.000Z");

function created(projectId: string, signer: string, appKey?: string) {
  const document = Ticket.utils.createDocument();
  document.header.id = `tk-${signer.slice(2, 6)}`;
  const action = signed(
    {
      ...Ticket.actions.initTicket({
        projectId,
        title: "Claimed as someone else's",
        description: "",
        revisionId: "rev-1",
        statusId: "tl-todo",
        sortKey: "a0",
        priority: "NONE",
        source: "NATIVE",
        createdBy: { address: BOB, appKey: null, label: null },
        createdAt: CLAIMED_AT,
        at: SIGNED_AT,
      } as never),
      timestampUtcMs: SIGNED_AT,
    },
    signer,
  );
  if (appKey)
    (
      action as unknown as { context: { signer: { app: { key: string } } } }
    ).context.signer.app.key = appKey;
  return Ticket.reducer(document, action) as TicketDocument;
}

const members = [
  { address: ALICE, handle: "alice" },
  { address: BOB, handle: "bob" },
];

async function createdLine() {
  const details = await screen.findByText(t("ticket.details.created"));
  return details.nextElementSibling?.textContent ?? "";
}

describe("the creator and creation time of a ticket", () => {
  // The screen half of 03 criterion 7; tests/sync/created-by.test.ts
  // claims it for the index and the activity rows.
  it("shows a member's INIT_TICKET as created by its signer at the operation's time in the detail view and the activity", async () => {
    const tl = project({ key: "TL" });
    const document = created(tl.header.id, ALICE);
    // The reducer keeps the overrides in state; only the reading ignores them.
    expect(document.state.global.createdBy.address).toBe(BOB);
    renderTicket({
      ticket: document,
      projects: [tl],
      workspace: workspace({ members }),
      container: "page",
      wide: true,
      now: NOW,
    });
    expect(await createdLine()).toBe(
      t("ticket.details.createdBy", {
        who: "alice",
        when: formatRelative(SIGNED_AT, NOW),
      }),
    );
    const activity = await screen.findByRole("region", {
      name: t("ticket.activity.title"),
    });
    const first = within(activity).getAllByRole("listitem")[0];
    expect(first.textContent).toContain(
      `alice ${t("ticket.activity.created")}`,
    );
    expect(first.querySelector("time")?.getAttribute("datetime")).toBe(
      SIGNED_AT,
    );
  });

  it("keeps the overrides on the bot's INIT_TICKET", async () => {
    const tl = project({ key: "TL" });
    renderTicket({
      ticket: created(tl.header.id, BOT, "did:key:bot"),
      projects: [tl],
      workspace: workspace({ members }),
      container: "page",
      wide: true,
      now: NOW,
    });
    expect(await createdLine()).toBe(
      t("ticket.details.createdBy", {
        who: "bob",
        when: formatRelative(CLAIMED_AT, NOW),
      }),
    );
  });
});
