// @vitest-environment happy-dom
// 05 "Delete": only a ticket whose `github` is null can be deleted; a linked
// one is offered no Delete. No operation links a ticket before M3, so the
// linked ticket's state is built directly.
import { cleanup, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { TicketDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, project, ticket, workspace } from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";

function linked(document: TicketDocument): TicketDocument {
  return {
    ...document,
    state: {
      ...document.state,
      global: {
        ...document.state.global,
        github: {
          repositoryId: "repo-1",
          githubRepoId: 7,
          owner: "acme",
          name: "api",
          number: 12,
          nodeId: "I_12",
          url: "https://github.com/acme/api/issues/12",
          state: "OPEN",
          stateReason: null,
          author: "alice",
          remoteUpdatedAt: AT,
          syncedAt: AT,
          base: {
            title: document.state.global.title,
            bodyHash: "",
            labels: [],
            assignees: [],
            state: "OPEN",
          },
          conflict: null,
          tracking: "TRACKED",
          stoppedReason: null,
        },
      },
    },
  } as TicketDocument;
}

const tl = project({ key: "TL" });

async function menuItems(document: TicketDocument) {
  renderTicket({
    ticket: document,
    projects: [tl],
    workspace: workspace(),
    role: "owner",
    me: ALICE,
  });
  await userEvent.click(
    await screen.findByRole("button", { name: t("ticket.menu") }),
  );
  await screen.findByRole("menu");
  return screen.getAllByRole("menuitem").map((item) => item.textContent);
}

describe("Delete in the ticket menu", () => {
  // AC 05-19
  it("is offered for a native ticket and not for one linked to GitHub, even to its creator and an owner", async () => {
    const native = ticket({ projectId: tl.header.id, number: 41, by: ALICE });
    expect(await menuItems(native)).toContain(t("ticket.delete.open"));
    cleanup();

    const issue = linked(
      ticket({ projectId: tl.header.id, number: 42, by: ALICE }),
    );
    const items = await menuItems(issue);
    expect(items).not.toContain(t("ticket.delete.open"));
    // The rest of the menu is still there, so the absence is Delete's alone.
    expect(items).toContain(t("ticket.copyTitle"));
  });
});
