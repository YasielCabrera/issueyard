// @vitest-environment happy-dom
import { cleanup, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type { WorkspaceData } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { pinClock } from "../testing/clock.js";
import { ALICE, project, issue, workspace } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { noAttachments } from "../testing/issue-harness.js";
import { journal } from "../issue/journal.js";
import { AttachmentServiceProvider } from "../issue/attachments.js";
import { GitHubStateAskProvider } from "../issue/github-state.js";
import type { IssueScope } from "../issue/scope.js";
import { InboxDetail } from "./detail.js";
import { item } from "./testing/fake-inbox-api.js";

const scopeOf = vi.hoisted(() => ({
  current: undefined as undefined | ((t: unknown) => unknown),
}));
vi.mock("../issue/issue-panel.js", async (orig) => ({
  ...(await orig<object>()),
  useIssueScope: (t: unknown) => scopeOf.current!(t),
}));
vi.mock("../issue/activity-view.js", async (orig) => ({
  ...(await orig<object>()),
  useIssueOperations: () => [],
}));
vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useDispatch: (document: unknown) => [document, () => undefined],
}));
vi.mock("../plan/page.js", () => ({
  PlanScreen: (props: { focusCommentId?: string; embedded?: boolean }) => (
    <div
      data-testid="plan"
      data-focus={props.focusCommentId ?? ""}
      data-embedded={String(!!props.embedded)}
    />
  ),
}));
vi.mock("../../lib/account.js", async (orig) => ({
  ...(await orig<object>()),
  useAccountPreferences: () => ({
    preferences: {},
    set: async () => undefined,
    ready: true,
  }),
}));

pinClock();
afterEach(() => {
  cleanup();
  journal.reset();
});

const HOSTILE =
  'Before <img src=x onerror=alert(1)> [click](javascript:alert(1)) <iframe src="https://evil.example"></iframe> after';

describe("the detail pane", () => {
  // AC 14-9
  it("renders an imported GitHub issue's hostile body inert", async () => {
    const alert = vi.fn();
    vi.stubGlobal("alert", alert);
    const iy = project({ key: "IY" });
    const imported = issue({
      id: "t1",
      projectId: iy.header.id,
      number: 1,
      description: HOSTILE,
    });
    const ws = workspace();
    const data: WorkspaceData = {
      driveId: "drive",
      slug: "acme",
      workspace: ws,
      projects: [iy],
      issues: [imported],
      plans: [],
      me: ALICE,
      role: "owner",
      roleFor: () => "member",
      folders: new Map(),
    };
    scopeOf.current = (doc) => ({
      issue: doc,
      dispatch: () => undefined,
      project: iy,
      projects: [iy],
      issues: [imported],
      plans: [],
      workspace: ws,
      slug: "acme",
      driveId: "drive",
      folders: new Map(),
      me: ALICE,
      role: "owner",
      roleFor: () => "member",
      writer: undefined,
      api: undefined,
    });
    renderInRouter(
      <GitHubStateAskProvider
        value={{ ask: true, dontAskAgain: () => undefined }}
      >
        <AttachmentServiceProvider service={noAttachments}>
          <WorkspaceProvider data={data}>
            <InboxDetail item={item({ issueId: "t1", type: "ASSIGNED" })} />
          </WorkspaceProvider>
        </AttachmentServiceProvider>
      </GitHubStateAskProvider>,
      "/acme/inbox",
    );
    const editor = await screen.findByRole("textbox", {
      name: t("issue.description.label"),
    });
    const body = (await within(editor).findByText(/onerror=alert/)).closest(
      ".iy-md",
    )!;
    expect(editor.querySelector("img, iframe, script")).toBeNull();
    expect(body.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(body.querySelector("img, iframe, script")).toBeNull();
    const link = [...body.querySelectorAll("a")].find(
      (a) => a.textContent === "click",
    );
    expect(link?.getAttribute("href") ?? "").not.toMatch(/^javascript:/i);
    expect(alert).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("says an item is gone when its issue isn't held", async () => {
    const data = {
      driveId: "d",
      slug: "acme",
      workspace: workspace(),
      projects: [],
      issues: [],
      plans: [],
      me: ALICE,
      role: "owner",
      roleFor: () => "member",
      folders: new Map(),
    } as WorkspaceData;
    renderInRouter(
      <WorkspaceProvider data={data}>
        <InboxDetail item={item({ issueId: "zz" })} />
      </WorkspaceProvider>,
    );
    expect(await screen.findByText(t("inbox.detail.gone"))).toBeTruthy();
  });

  it("shows the sync card, the forged summary and the stuck state", async () => {
    const data = {
      driveId: "d",
      slug: "acme",
      workspace: workspace(),
      projects: [],
      issues: [],
      plans: [],
      me: ALICE,
      role: "owner",
      roleFor: () => "member",
      folders: new Map(),
    } as WorkspaceData;
    const view = (i: ReturnType<typeof item>) =>
      renderInRouter(
        <WorkspaceProvider data={data}>
          <InboxDetail item={i} />
        </WorkspaceProvider>,
      );
    const a = view(
      item({
        type: "SYNC_ERROR",
        issueId: null,
        payload: { repository: "acme/api", error: "Bad credentials" },
      }),
    );
    expect(
      await screen.findByText(
        t("inbox.detail.syncError", { repository: "acme/api" }),
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Bad credentials")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: t("common.showDetails") }),
    );
    expect(screen.getByText("Bad credentials")).toBeTruthy();
    a.unmount();
    const b = view(
      item({
        type: "FORGED_OPERATION",
        issueId: null,
        payload: {
          operationType: "ASSIGN_NUMBER",
          documentType: "issueyard/issue",
        },
      }),
    );
    expect(await screen.findByText(t("inbox.detail.forged"))).toBeTruthy();
    b.unmount();
    view(
      item({
        type: "SYNC_STUCK",
        issueId: null,
        payload: { since: "2026-12-01T00:00:00Z" },
      }),
    );
    expect(
      await screen.findByText(t("inbox.detail.stuck.admins")),
    ).toBeTruthy();
  });

  describe("plans and lost edits", () => {
    const plan = {
      header: { id: "p1" },
      state: { global: { issueId: "t1", number: 1 } },
    };
    const view = (i: ReturnType<typeof item>) => {
      const iy = project({ key: "IY" });
      const held = issue({ id: "t1", projectId: iy.header.id, number: 1 });
      const ws = workspace();
      const data = {
        driveId: "d",
        slug: "acme",
        workspace: ws,
        projects: [iy],
        issues: [held],
        plans: [plan],
        me: ALICE,
        role: "owner",
        roleFor: () => "member",
        folders: new Map(),
      } as unknown as WorkspaceData;
      scopeOf.current = (doc) => ({
        issue: doc,
        dispatch: () => undefined,
        project: iy,
        projects: [iy],
        issues: [held],
        plans: [plan],
        workspace: ws,
        slug: "acme",
        driveId: "d",
        folders: new Map(),
        me: ALICE,
        role: "owner",
        roleFor: () => "member",
        writer: undefined,
        api: undefined,
      });
      return renderInRouter(
        <AttachmentServiceProvider service={noAttachments}>
          <WorkspaceProvider data={data}>
            <InboxDetail item={i} />
          </WorkspaceProvider>
        </AttachmentServiceProvider>,
        "/acme/inbox",
      );
    };

    it("opens the plan with the comment highlighted for a plan comment and for a mention in one", async () => {
      for (const type of ["PLAN_COMMENTED", "MENTIONED"] as const) {
        const rendered = view(
          item({
            type,
            planId: "p1",
            planNumber: 1,
            commentId: "pc1",
            payload: type === "MENTIONED" ? { in: "plan_comment" } : {},
          }),
        );
        const shown = await screen.findByTestId("plan");
        expect(shown.getAttribute("data-focus")).toBe("pc1");
        expect(shown.getAttribute("data-embedded")).toBe("true");
        rendered.unmount();
      }
    });

    it("opens the plan for an edit that didn't apply to a plan", async () => {
      view(
        item({
          type: "EDIT_NOT_APPLIED",
          planId: "p1",
          planNumber: 1,
          payload: { target: "plan", error: "StaleRevision" },
        }),
      );
      expect(await screen.findByTestId("plan")).toBeTruthy();
    });

    it("opens the issue for a lost description edit with its changes that didn't apply open", async () => {
      journal.record("t1", [
        {
          id: "a1",
          type: "SET_DESCRIPTION",
          input: { description: "mine", at: "2026-12-01T09:00:00.000Z" },
        },
      ]);
      journal.fail("a1", "STALE_REVISION");
      view(
        item({
          type: "EDIT_NOT_APPLIED",
          payload: { target: "description", error: "StaleRevision" },
        }),
      );
      expect(await screen.findByText(t("issue.unapplied.again"))).toBeTruthy();
      expect(screen.queryByTestId("plan")).toBeNull();
    });
  });
});
