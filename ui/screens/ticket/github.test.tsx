// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { Ticket } from "document-models/ticket";
import { Workspace } from "document-models/workspace";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { GitHubApi, TicketPushState } from "../../lib/github-api.js";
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
      Ticket.actions.linkGithubIssue({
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
  it("asks before a status change closes or reopens the GitHub issue, unless the person chose Don't ask again", async () => {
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

function githubApi(state: Partial<TicketPushState> = {}): GitHubApi {
  const never = () => new Promise<never>(() => undefined);
  return {
    status: never,
    localAccounts: never,
    secrets: never,
    deviceStart: never,
    devicePoll: never,
    pasteToken: never,
    grant: never,
    installations: never,
    repositories: never,
    preview: never,
    resumeTracking: never,
    syncNow: never,
    differences: never,
    modeSwitch: never,
    addConnection: never,
    removeConnection: never,
    setMemberGitHub: never,
    ticketState: () =>
      Promise.resolve({ push: null, comments: [], publish: null, ...state }),
    retry: vi.fn(() => Promise.resolve({ queued: true })),
    refreshTicket: vi.fn(() => Promise.resolve({ queued: true })),
    issues: never,
    issue: never,
    prepareGitHubIssue: never,
  };
}

describe("the GitHub parts of the ticket", () => {
  it("resolves a conflict with Keep GitHub's, Keep mine or a merged title", async () => {
    const tl = bound();
    const conflicted = () =>
      apply(
        Ticket,
        linked(tl),
        [
          Ticket.actions.setConflict({
            fields: ["title"],
            remote: { title: "GitHub title" },
            detectedAt: AT,
            at: AT,
          }),
        ],
        BOT,
      );
    for (const [button, title] of [
      ["ticket.github.keepRemote", "GitHub title"],
      ["ticket.github.keepLocal", "Fix login redirect"],
    ] as const) {
      const harness = renderTicket({
        ticket: conflicted(),
        projects: [tl],
        workspace: workspace({ members }),
      });
      const banner = await screen.findByRole("alert", {
        name: t("ticket.github.conflict.title"),
      });
      expect(within(banner).getByText("GitHub title")).toBeTruthy();
      await userEvent.setup().click(within(banner).getByText(t(button)));
      const state = harness.ticket().state.global;
      expect(state.title).toBe(title);
      expect(state.github!.conflict).toBeNull();
      expect(state.github!.base.title).toBe("GitHub title");
      cleanup();
    }
    const harness = renderTicket({
      ticket: conflicted(),
      projects: [tl],
      workspace: workspace({ members }),
    });
    const user = userEvent.setup();
    const banner = await screen.findByRole("alert", {
      name: t("ticket.github.conflict.title"),
    });
    await user.click(within(banner).getByText(t("ticket.github.merge")));
    const field = within(banner).getByLabelText(t("ticket.title"));
    await user.clear(field);
    await user.type(field, "Merged title");
    await user.click(within(banner).getByText(t("ticket.github.saveMerge")));
    expect(harness.ticket().state.global.title).toBe("Merged title");
    expect(harness.ticket().state.global.github!.conflict).toBeNull();
  });

  it("shows the sync state with Retry, stops tracking after asking, and marks an unposted comment", async () => {
    const tl = bound();
    const retry = vi.fn(() => Promise.resolve({ queued: true }));
    const api = githubApi({
      push: {
        queued: false,
        error: "acme/api is archived on GitHub",
        rejected: [],
        heldFields: [],
        heldReason: null,
      },
      comments: [{ commentId: "c1", error: "NOT_CONNECTED", unposted: true }],
    });
    api.retry = retry;
    const harness = renderTicket({
      ticket: apply(Ticket, linked(tl), [
        Ticket.actions.addComment({
          id: "c1",
          body: "Not on GitHub yet",
          internal: false,
          at: AT,
        }),
      ]),
      projects: [tl],
      workspace: workspace({ members }),
      githubApi: api,
    });
    const user = userEvent.setup();
    expect(await screen.findByText("acme/api#12")).toBeTruthy();
    expect(
      await screen.findByText(
        t("ticket.github.error", { message: "acme/api is archived on GitHub" }),
      ),
    ).toBeTruthy();
    expect(screen.getByText(t("ticket.github.unposted"))).toBeTruthy();
    await user.click(screen.getByText(t("ticket.github.retry")));
    expect(retry).toHaveBeenCalledWith(harness.ticket().header.id);

    await user.click(screen.getByRole("button", { name: t("ticket.menu") }));
    await user.click(await screen.findByText(t("ticket.github.stop")));
    expect(
      await screen.findByText(
        t("ticket.github.stopBody", { ref: "acme/api#12" }),
      ),
    ).toBeTruthy();
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: t("ticket.github.stop"),
      }),
    );
    expect(harness.ticket().state.global.github!.tracking).toBe("STOPPED");
    expect(
      await screen.findByText(
        t("ticket.github.notSyncing", {
          reason: t("ticket.github.stopped.USER"),
        }),
      ),
    ).toBeTruthy();
    await user.click(screen.getByText(t("ticket.github.resume")));
    expect(harness.ticket().state.global.github!.tracking).toBe("TRACKED");
  });

  it("publishes a native ticket to the default repository from the menu", async () => {
    const tl = bound();
    const harness = renderTicket({
      ticket: ticket({ projectId: tl.header.id, number: 7 }),
      projects: [tl],
      workspace: workspace({ members }),
      githubApi: githubApi(),
    });
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: t("ticket.menu") }),
    );
    await user.click(await screen.findByText(t("ticket.github.publish")));
    expect(harness.ticket().state.global.publishRequest?.repositoryId).toBe(
      "repo-1",
    );
    expect(
      await screen.findByText(
        t("ticket.github.publishing", { repo: "acme/api" }),
      ),
    ).toBeTruthy();
  });
});
