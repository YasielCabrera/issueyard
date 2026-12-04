// @vitest-environment happy-dom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { Ticket } from "document-models/ticket";
import { Workspace } from "document-models/workspace";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ProjectDocument, TicketDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  AT,
  BOT,
  apply,
  project,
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

function bound(syncMode: "TWO_WAY" | "IMPORT" = "TWO_WAY"): ProjectDocument {
  return apply(Project, project({ key: "TL" }), [
    Project.actions.addRepository({
      repository: {
        id: "repo-1",
        host: "github.com",
        owner: "acme",
        name: "api",
        githubRepoId: 7,
        connectionId: "c1",
        syncMode,
        intakeStatusId: "tl-backlog",
        importClosedSince: null,
        isDefault: true,
        publishNewTickets: true,
      },
      at: AT,
    }),
  ]);
}

/** TL-42, tracking acme/api#12. */
function linked(tl: ProjectDocument): TicketDocument {
  return apply(
    Ticket,
    ticket({ projectId: tl.header.id, number: 42 }),
    [
      Ticket.actions.linkIssue({
        repositoryId: "repo-1",
        githubRepoId: 7,
        owner: "acme",
        name: "api",
        number: 12,
        nodeId: "I_12",
        url: "https://github.com/acme/api/issues/12",
        state: "OPEN",
        remoteUpdatedAt: AT,
        base: {
          title: "Fix login redirect",
          bodyHash: "h",
          labels: [],
          assignees: [],
          state: "OPEN",
        },
        keep: "LOCAL",
        remote: {
          title: "Fix login redirect",
          description: "",
          labelIds: [],
          assignees: [],
          statusId: "tl-todo",
        },
        at: AT,
      }),
    ],
    BOT,
  );
}

const members = [{ address: ALICE, handle: "alice", displayName: "Alice" }];

async function pickStatus(name: string) {
  const user = userEvent.setup();
  await user.click(
    (
      await screen.findAllByRole("button", {
        name: t("ticket.property.status"),
      })
    )[0],
  );
  await user.click(await screen.findByRole("option", { name }));
  return user;
}

describe("GitHub-linked tickets", () => {
  // AC 05-7
  it("asks before a status change closes or reopens the issue, unless the person chose Don't ask again", async () => {
    const tl = bound();
    const dontAskAgain = vi.fn();
    const harness = renderTicket({
      ticket: linked(tl),
      projects: [tl],
      workspace: workspace({ members }),
      ask: { ask: true, dontAskAgain },
    });
    await pickStatus("In Progress");
    expect(screen.queryByText(t("ticket.github.stateTitle"))).toBeNull();
    expect(harness.ticket().state.global.statusId).toBe("tl-in-progress");

    let user = await pickStatus("Done");
    expect(
      await screen.findByText(
        t("ticket.github.closes", { ref: "acme/api#12" }),
      ),
    ).toBeTruthy();
    await user.click(screen.getByText(t("ticket.github.stateCancel")));
    expect(harness.ticket().state.global.statusId).toBe("tl-in-progress");

    user = await pickStatus("Done");
    await user.click(await screen.findByText(t("ticket.github.dontAsk")));
    await user.click(screen.getByText(t("ticket.github.stateContinue")));
    await waitFor(() =>
      expect(harness.ticket().state.global.statusId).toBe("tl-done"),
    );
    expect(dontAskAgain).toHaveBeenCalledOnce();
    cleanup();

    const quiet = renderTicket({
      ticket: harness.ticket(),
      projects: [tl],
      workspace: workspace({ members }),
      ask: { ask: false, dontAskAgain },
    });
    await pickStatus("Todo");
    expect(screen.queryByText(t("ticket.github.stateTitle"))).toBeNull();
    expect(quiet.ticket().state.global.statusId).toBe("tl-todo");
  });

  // AC 05-26
  it("refuses a move with the stop-tracking message and copies a branch name with the mapped GitHub login", async () => {
    const tl = bound();
    const ws = apply(
      Workspace,
      workspace({ members }),
      [
        Workspace.actions.setMemberGithub({
          address: ALICE,
          githubLogin: "alice-gh",
          githubUserId: 1,
          at: AT,
        }),
      ],
      BOT,
    );
    renderTicket({
      ticket: linked(tl),
      projects: [tl, project({ key: "OPS" })],
      workspace: ws,
    });
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: t("ticket.copyBranch") }),
    );
    // user-event stands in for the clipboard.
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toBe(
        "alice-gh/tl-42-fix-login-redirect",
      ),
    );
    await user.click(screen.getByRole("button", { name: t("ticket.menu") }));
    await user.click(await screen.findByText(t("ticket.move.open")));
    expect(await screen.findByText(t("ticket.move.linked"))).toBeTruthy();
    expect(
      screen.getByRole("button", { name: t("ticket.move.submit") }),
    ).toHaveProperty("disabled", true);
  });

  // AC 08-32
  it("shows the title and description of an IMPORT repository's ticket read-only", async () => {
    const tl = bound("IMPORT");
    renderTicket({
      ticket: linked(tl),
      projects: [tl],
      workspace: workspace({ members }),
    });
    expect(await screen.findByText("Fix login redirect")).toBeTruthy();
    expect(
      screen.queryByRole("textbox", { name: t("ticket.title") }),
    ).toBeNull();
    cleanup();
    const twoWay = bound();
    renderTicket({
      ticket: linked(twoWay),
      projects: [twoWay],
      workspace: workspace({ members }),
    });
    expect(
      await screen.findByRole("textbox", { name: t("ticket.title") }),
    ).toBeTruthy();
  });
});
