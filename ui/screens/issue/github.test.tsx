// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { Issue } from "document-models/issue";
import { Workspace } from "document-models/workspace";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { GitHubApi, IssuePushState } from "../../lib/github-api.js";
import type { ProjectDocument, IssueDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  AT,
  BOT,
  apply,
  project,
  issue,
  workspace,
} from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

function bound(syncMode: "TWO_WAY" | "IMPORT" = "TWO_WAY"): ProjectDocument {
  return apply(Project, project({ key: "IY" }), [
    Project.actions.addRepository({
      repository: {
        id: "repo-1",
        host: "github.com",
        owner: "acme",
        name: "api",
        githubRepoId: 7,
        connectionId: "c1",
        syncMode,
        intakeStatusId: "iy-backlog",
        importClosedSince: null,
        isDefault: true,
        publishNewIssues: true,
      },
      at: AT,
    }),
  ]);
}

/** IY-42, tracking acme/api#12. */
function linked(iy: ProjectDocument): IssueDocument {
  return apply(
    Issue,
    issue({ projectId: iy.header.id, number: 42 }),
    [
      Issue.actions.linkGithubIssue({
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
          statusId: "iy-todo",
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
        name: t("issue.property.status"),
      })
    )[0],
  );
  await user.click(await screen.findByRole("option", { name }));
  return user;
}

describe("GitHub-linked issues", () => {
  // AC 05-7
  it("asks before a status change closes or reopens the GitHub issue, unless the person chose Don't ask again", async () => {
    const iy = bound();
    const dontAskAgain = vi.fn();
    const harness = renderIssue({
      issue: linked(iy),
      projects: [iy],
      workspace: workspace({ members }),
      ask: { ask: true, dontAskAgain },
    });
    await pickStatus("In Progress");
    expect(screen.queryByText(t("issue.github.stateTitle"))).toBeNull();
    expect(harness.issue().state.global.statusId).toBe("iy-in-progress");

    let user = await pickStatus("Done");
    expect(
      await screen.findByText(t("issue.github.closes", { ref: "acme/api#12" })),
    ).toBeTruthy();
    await user.click(screen.getByText(t("issue.github.stateCancel")));
    expect(harness.issue().state.global.statusId).toBe("iy-in-progress");

    user = await pickStatus("Done");
    await user.click(await screen.findByText(t("issue.github.dontAsk")));
    await user.click(screen.getByText(t("issue.github.stateContinue")));
    await waitFor(() =>
      expect(harness.issue().state.global.statusId).toBe("iy-done"),
    );
    expect(dontAskAgain).toHaveBeenCalledOnce();
    cleanup();

    const quiet = renderIssue({
      issue: harness.issue(),
      projects: [iy],
      workspace: workspace({ members }),
      ask: { ask: false, dontAskAgain },
    });
    await pickStatus("Todo");
    expect(screen.queryByText(t("issue.github.stateTitle"))).toBeNull();
    expect(quiet.issue().state.global.statusId).toBe("iy-todo");
  });

  // AC 05-26
  it("refuses a move with the stop-tracking message and copies a branch name with the mapped GitHub login", async () => {
    const iy = bound();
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
    renderIssue({
      issue: linked(iy),
      projects: [iy, project({ key: "OPS" })],
      workspace: ws,
    });
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: t("issue.copyBranch") }),
    );
    // user-event stands in for the clipboard.
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toBe(
        "alice-gh/iy-42-fix-login-redirect",
      ),
    );
    await user.click(screen.getByRole("button", { name: t("issue.menu") }));
    await user.click(await screen.findByText(t("issue.move.open")));
    expect(await screen.findByText(t("issue.move.linked"))).toBeTruthy();
    expect(
      screen.getByRole("button", { name: t("issue.move.submit") }),
    ).toHaveProperty("disabled", true);
  });

  // AC 08-32
  it("shows the title and description of an IMPORT repository's issue read-only", async () => {
    const iy = bound("IMPORT");
    renderIssue({
      issue: linked(iy),
      projects: [iy],
      workspace: workspace({ members }),
    });
    expect(await screen.findByText("Fix login redirect")).toBeTruthy();
    expect(
      screen.queryByRole("textbox", { name: t("issue.title") }),
    ).toBeNull();
    cleanup();
    const twoWay = bound();
    renderIssue({
      issue: linked(twoWay),
      projects: [twoWay],
      workspace: workspace({ members }),
    });
    expect(
      await screen.findByRole("textbox", { name: t("issue.title") }),
    ).toBeTruthy();
  });
});

function githubApi(state: Partial<IssuePushState> = {}): GitHubApi {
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
    issueState: () =>
      Promise.resolve({ push: null, comments: [], publish: null, ...state }),
    retry: vi.fn(() => Promise.resolve({ queued: true })),
    refreshIssue: vi.fn(() => Promise.resolve({ queued: true })),
    issues: never,
    issue: never,
    prepareGitHubIssue: never,
  };
}

describe("the GitHub parts of the issue", () => {
  it("resolves a conflict with Keep GitHub's, Keep mine or a merged title", async () => {
    const iy = bound();
    const conflicted = () =>
      apply(
        Issue,
        linked(iy),
        [
          Issue.actions.setConflict({
            fields: ["title"],
            remote: { title: "GitHub title" },
            detectedAt: AT,
            at: AT,
          }),
        ],
        BOT,
      );
    for (const [button, title] of [
      ["issue.github.keepRemote", "GitHub title"],
      ["issue.github.keepLocal", "Fix login redirect"],
    ] as const) {
      const harness = renderIssue({
        issue: conflicted(),
        projects: [iy],
        workspace: workspace({ members }),
      });
      const banner = await screen.findByRole("alert", {
        name: t("issue.github.conflict.title"),
      });
      expect(within(banner).getByText("GitHub title")).toBeTruthy();
      await userEvent.setup().click(within(banner).getByText(t(button)));
      const state = harness.issue().state.global;
      expect(state.title).toBe(title);
      expect(state.github!.conflict).toBeNull();
      expect(state.github!.base.title).toBe("GitHub title");
      cleanup();
    }
    const harness = renderIssue({
      issue: conflicted(),
      projects: [iy],
      workspace: workspace({ members }),
    });
    const user = userEvent.setup();
    const banner = await screen.findByRole("alert", {
      name: t("issue.github.conflict.title"),
    });
    await user.click(within(banner).getByText(t("issue.github.merge")));
    const field = within(banner).getByLabelText(t("issue.title"));
    await user.clear(field);
    await user.type(field, "Merged title");
    await user.click(within(banner).getByText(t("issue.github.saveMerge")));
    expect(harness.issue().state.global.title).toBe("Merged title");
    expect(harness.issue().state.global.github!.conflict).toBeNull();
  });

  it("shows the sync state with Retry, stops tracking after asking, and marks an unposted comment", async () => {
    const iy = bound();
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
    const harness = renderIssue({
      issue: apply(Issue, linked(iy), [
        Issue.actions.addComment({
          id: "c1",
          body: "Not on GitHub yet",
          internal: false,
          at: AT,
        }),
      ]),
      projects: [iy],
      workspace: workspace({ members }),
      githubApi: api,
    });
    const user = userEvent.setup();
    expect(await screen.findByText("acme/api#12")).toBeTruthy();
    expect(
      await screen.findByText(
        t("issue.github.error", { message: "acme/api is archived on GitHub" }),
      ),
    ).toBeTruthy();
    expect(screen.getByText(t("issue.github.unposted"))).toBeTruthy();
    await user.click(screen.getByText(t("issue.github.retry")));
    expect(retry).toHaveBeenCalledWith(harness.issue().header.id);

    await user.click(screen.getByRole("button", { name: t("issue.menu") }));
    await user.click(await screen.findByText(t("issue.github.stop")));
    expect(
      await screen.findByText(
        t("issue.github.stopBody", { ref: "acme/api#12" }),
      ),
    ).toBeTruthy();
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: t("issue.github.stop"),
      }),
    );
    expect(harness.issue().state.global.github!.tracking).toBe("STOPPED");
    expect(
      await screen.findByText(
        t("issue.github.notSyncing", {
          reason: t("issue.github.stopped.USER"),
        }),
      ),
    ).toBeTruthy();
    await user.click(screen.getByText(t("issue.github.resume")));
    expect(harness.issue().state.global.github!.tracking).toBe("TRACKED");
  });

  it("publishes a native issue to the default repository from the menu", async () => {
    const iy = bound();
    const harness = renderIssue({
      issue: issue({ projectId: iy.header.id, number: 7 }),
      projects: [iy],
      workspace: workspace({ members }),
      githubApi: githubApi(),
    });
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: t("issue.menu") }),
    );
    await user.click(await screen.findByText(t("issue.github.publish")));
    expect(harness.issue().state.global.publishRequest?.repositoryId).toBe(
      "repo-1",
    );
    expect(
      await screen.findByText(
        t("issue.github.publishing", { repo: "acme/api" }),
      ),
    ).toBeTruthy();
  });
});
