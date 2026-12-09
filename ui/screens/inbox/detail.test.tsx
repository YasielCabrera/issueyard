// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type { WorkspaceData } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, project, ticket, workspace } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { noAttachments } from "../testing/ticket-harness.js";
import { journal } from "../ticket/journal.js";
import { AttachmentServiceProvider } from "../ticket/attachments.js";
import { GitHubStateAskProvider } from "../ticket/github-state.js";
import type { TicketScope } from "../ticket/scope.js";
import { InboxDetail } from "./detail.js";
import { item } from "./testing/fake-inbox-api.js";

const scopeOf = vi.hoisted(() => ({
  current: undefined as undefined | ((t: unknown) => unknown),
}));
vi.mock("../ticket/ticket-panel.js", async (orig) => ({
  ...(await orig<object>()),
  useTicketScope: (t: unknown) => scopeOf.current!(t),
}));
vi.mock("../ticket/activity-view.js", async (orig) => ({
  ...(await orig<object>()),
  useTicketOperations: () => [],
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
    const tl = project({ key: "TL" });
    const imported = ticket({
      id: "t1",
      projectId: tl.header.id,
      number: 1,
      description: HOSTILE,
    });
    const ws = workspace();
    const data: WorkspaceData = {
      driveId: "drive",
      slug: "acme",
      workspace: ws,
      projects: [tl],
      tickets: [imported],
      plans: [],
      me: ALICE,
      role: "owner",
      roleFor: () => "member",
      folders: new Map(),
    };
    scopeOf.current = (doc) => ({
      ticket: doc,
      dispatch: () => undefined,
      project: tl,
      projects: [tl],
      tickets: [imported],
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
            <InboxDetail item={item({ ticketId: "t1", type: "ASSIGNED" })} />
          </WorkspaceProvider>
        </AttachmentServiceProvider>
      </GitHubStateAskProvider>,
      "/acme/inbox",
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: t("ticket.description.preview"),
      }),
    );
    const body = (await screen.findByText(/onerror=alert/)).closest(".tl-md")!;
    expect(body.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(body.querySelector("img, iframe, script")).toBeNull();
    const link = [...body.querySelectorAll("a")].find(
      (a) => a.textContent === "click",
    );
    expect(link?.getAttribute("href") ?? "").not.toMatch(/^javascript:/i);
    expect(alert).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("says an item is gone when its ticket isn't held", async () => {
    const data = {
      driveId: "d",
      slug: "acme",
      workspace: workspace(),
      projects: [],
      tickets: [],
      plans: [],
      me: ALICE,
      role: "owner",
      roleFor: () => "member",
      folders: new Map(),
    } as WorkspaceData;
    renderInRouter(
      <WorkspaceProvider data={data}>
        <InboxDetail item={item({ ticketId: "zz" })} />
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
      tickets: [],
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
        ticketId: null,
        payload: { repository: "acme/api", error: "Bad credentials" },
      }),
    );
    expect(
      await screen.findByText(
        t("inbox.detail.syncError", { repository: "acme/api" }),
      ),
    ).toBeTruthy();
    expect(screen.getByText("Bad credentials")).toBeTruthy();
    a.unmount();
    const b = view(
      item({
        type: "FORGED_OPERATION",
        ticketId: null,
        payload: {
          operationType: "ASSIGN_NUMBER",
          documentType: "ticket-landia/ticket",
        },
      }),
    );
    expect(await screen.findByText(t("inbox.detail.forged"))).toBeTruthy();
    b.unmount();
    view(
      item({
        type: "SYNC_STUCK",
        ticketId: null,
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
      state: { global: { ticketId: "t1", number: 1 } },
    };
    const view = (i: ReturnType<typeof item>) => {
      const tl = project({ key: "TL" });
      const held = ticket({ id: "t1", projectId: tl.header.id, number: 1 });
      const ws = workspace();
      const data = {
        driveId: "d",
        slug: "acme",
        workspace: ws,
        projects: [tl],
        tickets: [held],
        plans: [plan],
        me: ALICE,
        role: "owner",
        roleFor: () => "member",
        folders: new Map(),
      } as unknown as WorkspaceData;
      scopeOf.current = (doc) => ({
        ticket: doc,
        dispatch: () => undefined,
        project: tl,
        projects: [tl],
        tickets: [held],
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

    it("opens the ticket for a lost description edit with its changes that didn't apply open", async () => {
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
      expect(await screen.findByText(t("ticket.unapplied.again"))).toBeTruthy();
      expect(screen.queryByTestId("plan")).toBeNull();
    });
  });
});
