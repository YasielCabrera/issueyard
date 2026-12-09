// @vitest-environment happy-dom
// AC 05-36
import { cleanup, screen, within } from "@testing-library/react";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { t } from "../../strings/index.js";
import { shortAddress } from "../../shell/account-menu.js";
import {
  ALICE,
  apply,
  project,
  ticket,
  workspace,
} from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";
import { addressHandle } from "./properties.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";
const NOW = new Date("2026-12-01T13:00:00.000Z");

function show(
  members: { address: string; handle: string; displayName?: string | null }[],
) {
  const iy = project({ key: "IY" });
  const document = apply(
    Ticket,
    ticket({ projectId: iy.header.id, number: 7, by: ALICE }),
    [
      Ticket.actions.addComment({
        id: "c1",
        body: "Noted",
        internal: false,
        at: AT,
      }),
    ],
    ALICE,
  );
  renderTicket({
    ticket: document,
    projects: [iy],
    workspace: workspace({ members }),
    wide: true,
    now: NOW,
  });
}

async function surfaces() {
  const created = await screen.findByText(t("ticket.details.created"));
  const activity = await screen.findByRole("region", {
    name: t("ticket.activity.title"),
  });
  const comment = document.querySelector("[data-comment]") as HTMLElement;
  return {
    created: created.nextElementSibling?.textContent ?? "",
    activity: within(activity).getAllByRole("listitem")[0]?.textContent ?? "",
    author:
      comment.querySelector(".flex-1 span.font-medium")?.textContent ?? "",
  };
}

describe("a member's name on a ticket", () => {
  it("uses the profile's display name in the activity, the comment and Created by", async () => {
    show([
      {
        address: ALICE,
        handle: addressHandle(ALICE),
        displayName: "Owner",
      },
    ]);
    const seen = await surfaces();
    const created = t("ticket.activity.created");
    expect(seen.activity).toContain(`Owner ${created}`);
    expect(seen.activity).not.toContain(addressHandle(ALICE));
    expect(seen.author).toBe("Owner");
    expect(seen.created.startsWith("Owner ·")).toBe(true);
  });

  it("keeps a real handle when the profile has no display name", async () => {
    show([{ address: ALICE, handle: "alice" }]);
    const seen = await surfaces();
    expect(seen.activity).toContain(`alice ${t("ticket.activity.created")}`);
    expect(seen.author).toBe("alice");
    expect(seen.created.startsWith("alice")).toBe(true);
  });

  it("shows the short address when the only handle is the address stand-in", async () => {
    show([{ address: ALICE, handle: addressHandle(ALICE) }]);
    const seen = await surfaces();
    const who = shortAddress(ALICE);
    expect(seen.activity).toContain(`${who} ${t("ticket.activity.created")}`);
    expect(seen.activity).not.toContain(addressHandle(ALICE));
    expect(seen.author).toBe(who);
    expect(seen.created.startsWith(who)).toBe(true);
  });

  it("shows the short address when the signer has no profile", async () => {
    show([]);
    const seen = await surfaces();
    const who = shortAddress(ALICE);
    expect(seen.activity).toContain(`${who} ${t("ticket.activity.created")}`);
    expect(seen.author).toBe(who);
    expect(seen.created.startsWith(who)).toBe(true);
  });
});
