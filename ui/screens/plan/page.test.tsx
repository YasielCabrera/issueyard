// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Plan } from "document-models/plan";
import { Issue } from "document-models/issue";
import { Workspace } from "document-models/workspace";
import { planThreads, type PlanAnchor } from "@issueyard/plan-anchors";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { ActivityRow, PlanRevision } from "../../lib/index-api.js";
import { t } from "../../strings/index.js";
import { pinClock } from "../testing/clock.js";
import {
  ALICE,
  AT,
  BOB,
  BOT,
  apply,
  project,
  signed,
  issue,
  workspace,
} from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { plan, renderPlan } from "../testing/plan-harness.js";
import { renderIssue } from "../testing/issue-harness.js";
import { journal } from "../issue/journal.js";
import type { PlanAction } from "./editor.js";

pinClock();
afterEach(() => {
  cleanup();
  journal.reset();
});

const AGENT_KEY = "did:key:agent";

function world() {
  let ws = workspace({
    members: [
      { address: ALICE, handle: "alice", displayName: "Alice" },
      { address: BOB, handle: "bob", displayName: "Bob" },
    ],
  });
  ws = Workspace.reducer(
    ws,
    signed(
      Workspace.actions.registerAgent({
        entry: {
          id: "agent-1",
          label: "Claude Code",
          appKey: AGENT_KEY,
          onBehalfOf: ALICE,
          access: "ISSUES",
          mayPostToGitHub: false,
          createdAt: AT,
        },
        at: AT,
      }),
      BOT,
    ),
  );
  const iy = project({ key: "IY" });
  const tk = issue({ projectId: iy.header.id, number: 42 });
  return { ws, iy, tk };
}

const at = (minute: number) =>
  new Date(Date.UTC(2026, 11, 1, 11, minute)).toISOString();

/** Applies content edits in turn, each against the revision before it. */
function edited(issueId: string, contents: { title: string; body: string }[]) {
  let doc = plan(issueId, { number: 1, ...contents[0] });
  for (const [index, content] of contents.slice(1).entries())
    doc = Plan.reducer(
      doc,
      signed(
        Plan.actions.updatePlan({
          expectedRevision: doc.state.global.revision,
          expectedRevisionId: doc.state.global.revisionId,
          revisionId: `rev-${index + 2}`,
          ...content,
          at: at(index),
        }),
      ),
    );
  return doc;
}

const revisionRow = (
  revision: number,
  content: { title: string; body: string },
): PlanRevision => ({
  revision,
  revisionId: `rev-${revision}`,
  title: content.title,
  body: content.body,
  charsAdded: 1,
  charsRemoved: 0,
  actor: { kind: "HUMAN", address: ALICE, agentId: null, label: null },
  at: at(revision),
  operationId: `op-${revision}`,
  restoredFrom: null,
});

describe("the History tab", () => {
  // AC 07-13
  it("lists every content revision, and restoring revision 3 of a revision-7 plan makes revision 8 with its title and body", async () => {
    const { ws, iy, tk } = world();
    const contents = Array.from({ length: 7 }, (_, i) => ({
      title: `Title ${i + 1}`,
      body: `Body of revision ${i + 1}`,
    }));
    let doc = edited(tk.header.id, contents);
    doc = Plan.reducer(
      doc,
      signed(
        Plan.actions.updatePlan({
          expectedRevision: 7,
          expectedRevisionId: doc.state.global.revisionId,
          reviewStatus: "READY",
          at: at(30),
        }),
      ),
    );
    expect(doc.state.global).toMatchObject({
      revision: 7,
      reviewStatus: "READY",
    });
    const api = new FakeIndexApi();
    api.revisions.set(
      doc.header.id,
      contents.map((content, i) => revisionRow(i + 1, content)).reverse(),
    );
    const h = renderPlan({
      plan: doc,
      issue: tk,
      project: iy,
      workspace: ws,
      api,
    });

    const tab = await screen.findByRole("tab", { name: /History/ });
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
    const history = await screen.findByText("Revision 7");
    const list = history.closest("[data-plan-history]")!;
    expect(
      [...list.querySelectorAll("[data-history-revision]")].map((item) =>
        item.getAttribute("data-history-revision"),
      ),
    ).toEqual(["7", "6", "5", "4", "3", "2", "1"]);

    fireEvent.click(within(list as HTMLElement).getByText("Revision 3"));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Body of revision 3");
    fireEvent.click(within(dialog).getByText(t("plan.history.restore")));

    await waitFor(() => expect(h.plan().state.global.revision).toBe(8));
    expect(h.plan().state.global).toMatchObject({
      title: "Title 3",
      body: "Body of revision 3",
      reviewStatus: "READY",
    });
    expect(h.dispatched.at(-1)?.input).toMatchObject({
      restoredFromRevision: 3,
      expectedRevision: 7,
    });
  });
});

describe("the lost-edit banner", () => {
  // AC 07-6
  it("names who changed the plan first, and Apply mine again makes a new revision with my text and resolves my comments", async () => {
    const { ws, iy, tk } = world();
    let doc = plan(tk.header.id, { number: 1, body: "Shared text" });
    doc = Plan.reducer(
      doc,
      signed(
        Plan.actions.addPlanComment({ id: "c1", body: "Fix this", at: AT }),
        BOB,
      ),
    );
    const base = doc.state.global;
    const mine = Plan.actions.updatePlan({
      expectedRevision: base.revision,
      expectedRevisionId: base.revisionId,
      revisionId: "mine",
      body: "Alice's text",
      resolveCommentIds: ["c1"],
      at: at(1),
    });
    doc = Plan.reducer(
      doc,
      signed(
        Plan.actions.updatePlan({
          expectedRevision: base.revision,
          expectedRevisionId: base.revisionId,
          revisionId: "theirs",
          body: "Bob's text",
          at: at(0),
        }),
        BOB,
      ),
    );
    journal.record(doc.header.id, [mine]);
    journal.fail(mine.id, "STALE_REVISION");

    const h = renderPlan({ plan: doc, issue: tk, project: iy, workspace: ws });
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain(
      "didn't apply because Bob changed the plan first",
    );
    expect(
      within(banner).getByRole("checkbox").getAttribute("data-state"),
    ).toBe("checked");
    fireEvent.click(within(banner).getByText(t("plan.lost.apply")));

    await waitFor(() =>
      expect(h.plan().state.global.body).toBe("Alice's text"),
    );
    expect(h.plan().state.global.revision).toBe(base.revision + 2);
    expect(
      h.plan().state.global.comments.find((c) => c.id === "c1")?.resolvedAt,
    ).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByText(t("plan.lost.apply"))).toBeNull(),
    );
  });
});

const quoted = (text: string, source: string): PlanAnchor => ({
  quote: { text, prefix: "", suffix: "" },
  source,
  revision: 1,
});

function commented(
  issueId: string,
  body: string,
  comments: { id: string; anchor?: PlanAnchor; parentId?: string }[],
  resolve: string[] = [],
) {
  const actions: PlanAction[] = comments.map((c) =>
    Plan.actions.addPlanComment({
      id: c.id,
      body: `Comment ${c.id}`,
      ...(c.anchor ? { anchor: c.anchor } : {}),
      ...(c.parentId ? { parentId: c.parentId } : {}),
      at: AT,
    }),
  );
  let doc = plan(issueId, { number: 1, body, actions });
  if (resolve.length)
    doc = apply(Plan, doc, [
      Plan.actions.updatePlan({
        expectedRevision: 1,
        expectedRevisionId: "rev-1",
        resolveCommentIds: resolve,
        at: AT,
      }),
    ]);
  return doc;
}

const cards = (root: ParentNode) =>
  [...root.querySelectorAll("[data-comment-id]")].map((card) => [
    card.getAttribute("data-comment-id"),
    card.getAttribute("data-anchor-status"),
  ]);

describe("the comment panel", () => {
  // AC 07-10
  it("lists the threads of the anchor fixture in the order and state of planThreads", async () => {
    const { ws, iy, tk } = world();
    const body = "Alpha one.\n\nBeta two.\n";
    const doc = commented(
      tk.header.id,
      body,
      [
        { id: "whole" },
        { id: "beta", anchor: quoted("two", "Beta two.") },
        { id: "gone", anchor: quoted("three", "Gamma three.") },
        { id: "reply-to-beta", parentId: "beta" },
        { id: "alpha", anchor: quoted("one", "Alpha one.") },
        { id: "moved", anchor: quoted("Beta", "Beta 2.") },
      ],
      ["alpha"],
    );
    const expected = planThreads(doc.state.global).threads.map((thread) => [
      thread.comment.id,
      thread.location?.status ?? "whole",
      thread.comment.resolvedAt ? "resolved" : "open",
    ]);
    expect(expected.map(([id]) => id)).toEqual([
      "alpha",
      "beta",
      "moved",
      "whole",
      "gone",
    ]);
    renderPlan({ plan: doc, issue: tk, project: iy, workspace: ws });
    const panel = (await screen.findByText(/Comment beta/)).closest(
      "[data-plan-panel]",
    )!;
    expect(cards(panel)).toEqual(
      expected
        .filter(([, , s]) => s === "open")
        .map(([id, status]) => [id, status]),
    );
    expect(
      panel.querySelector("[data-comment-id=beta] [data-reply-id]")
        ?.textContent,
    ).toContain("Comment reply-to-beta");

    fireEvent.mouseDown(screen.getByRole("tab", { name: /Resolved/ }));
    fireEvent.click(screen.getByRole("tab", { name: /Resolved/ }));
    await screen.findByText(/Comment alpha/);
    expect(cards(panel)).toEqual([["alpha", "current"]]);
  });

  // AC 07-9
  it("shows a moved comment as moved and a deleted passage as outdated with its stored source", async () => {
    const { ws, iy, tk } = world();
    const body = "Intro.\n\nKeep this passage.\n\nDrop this passage.";
    let doc = commented(tk.header.id, body, [
      { id: "kept", anchor: quoted("Keep this passage", "Keep this passage.") },
      {
        id: "dropped",
        anchor: quoted("Drop this passage", "Drop this passage."),
      },
    ]);
    doc = apply(Plan, doc, [
      Plan.actions.updatePlan({
        expectedRevision: 1,
        expectedRevisionId: "rev-1",
        revisionId: "rev-2",
        body: "Intro.\n\nNew lead. Keep this passage, moved.",
        at: AT,
      }),
    ]);
    renderPlan({ plan: doc, issue: tk, project: iy, workspace: ws });
    await screen.findByText(/Comment kept/);
    const kept = screen.getByText(/Comment kept/).closest("[data-comment-id]")!;
    const dropped = screen
      .getByText(/Comment dropped/)
      .closest("[data-comment-id]")!;
    expect(kept.getAttribute("data-anchor-status")).toBe("moved");
    expect(dropped.getAttribute("data-anchor-status")).toBe("outdated");
    expect(
      within(dropped as HTMLElement).getByText(t("plan.thread.outdated")),
    ).toBeTruthy();
    expect(dropped.querySelector("[data-stored-source]")?.textContent).toBe(
      "Drop this passage.",
    );
    expect(dropped.textContent).toContain("Written on revision 1");
  });
});

describe("plans on the issue", () => {
  const REF = "attachment://v1:design.png";

  function withFile() {
    const { ws, iy, tk } = world();
    const tkWithFile = apply(Issue, tk, [
      Issue.actions.addAttachment({
        id: "file-1",
        ref: REF,
        name: "design.png",
        mimeType: "image/png",
        sizeBytes: 10,
        at: AT,
      }),
    ]);
    const used = plan(tkWithFile.header.id, {
      number: 1,
      body: `See ![design](${REF})`,
    });
    return { ws, iy, tk: tkWithFile, used };
  }

  /** Picks Remove from a card's "⋯" menu. */
  async function removeFrom(card: HTMLElement) {
    await userEvent.click(
      within(card).getByRole("button", {
        name: t("issue.attachment.actions", { name: "design.png" }),
      }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: t("issue.attachment.removeItem"),
      }),
    );
  }

  // AC 05-40
  it("adds a file to the end of the description from its card's menu", async () => {
    const { ws, iy, tk } = withFile();
    const h = renderIssue({ issue: tk, projects: [iy], workspace: ws });
    const card = await screen
      .findByText("design.png")
      .then((n) => n.closest("li")!);
    expect(card.getAttribute("draggable")).toBe("true");
    await userEvent.click(
      within(card).getByRole("button", {
        name: t("issue.attachment.actions", { name: "design.png" }),
      }),
    );
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual([
      t("issue.attachment.addToDescription"),
      t("issue.attachment.copyMarkdown"),
      t("issue.attachment.downloadItem"),
      t("issue.attachment.removeItem"),
    ]);
    await userEvent.click(
      screen.getByRole("menuitem", {
        name: t("issue.attachment.addToDescription"),
      }),
    );
    await waitFor(
      () =>
        expect(h.issue().state.global.description).toBe(
          `![design.png](${REF})\n`,
        ),
      { timeout: 3000 },
    );
  });

  // AC 07-15
  it("refuses to remove a file a plan uses, and a deleted plan leaves the file removable on the issue", async () => {
    const { ws, iy, tk, used } = withFile();
    const h = renderIssue({
      issue: tk,
      projects: [iy],
      workspace: ws,
      plans: [used],
    });
    const card = await screen
      .findByText("design.png")
      .then((n) => n.closest("li")!);
    expect(card.querySelector("[data-used-by]")?.textContent).toBe(
      "Used by IY-42/P1",
    );
    await removeFrom(card);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.dispatched.map((d) => d.action.type)).not.toContain(
      "REMOVE_ATTACHMENT",
    );
    cleanup();

    const after = renderIssue({
      issue: tk,
      projects: [iy],
      workspace: ws,
      plans: [],
    });
    const left = await screen
      .findByText("design.png")
      .then((n) => n.closest("li")!);
    expect(left.querySelector("[data-used-by]")).toBeNull();
    expect(after.issue().state.global.attachments.map((a) => a.ref)).toEqual([
      REF,
    ]);
    await removeFrom(left);
    fireEvent.click(
      await screen.findByText(t("issue.attachment.removeConfirm")),
    );
    await waitFor(() =>
      expect(after.issue().state.global.attachments).toEqual([]),
    );
  });

  // AC 07-16
  it("shows plan events on the timeline with a member or Agent (for Member) as the actor", async () => {
    const { ws, iy, tk } = world();
    const row = (
      id: string,
      type: string,
      actor: ActivityRow["actor"],
      summary: Record<string, unknown> = {},
    ): ActivityRow => ({
      id,
      issueId: tk.header.id,
      planId: "plan-a1b2c3",
      planNumber: 1,
      operationId: id,
      type,
      family: "PLAN",
      actor,
      at: at(id === "created" ? 1 : 20),
      summary,
    });
    const api = new FakeIndexApi();
    api.activity = [
      row("edited", "plan_edited", {
        kind: "HUMAN",
        address: BOB,
        agentId: null,
        label: null,
      }),
      row(
        "created",
        "plan_created",
        { kind: "AGENT", address: ALICE, agentId: "agent-1", label: null },
        { title: "Ship it" },
      ),
    ];
    renderIssue({ issue: tk, projects: [iy], workspace: ws, api });
    const added = await screen.findByText(/added plan IY-42\/P1 Ship it/);
    expect(added.closest("p")?.textContent).toMatch(
      /^Claude Code \(for Alice\) added plan IY-42\/P1 Ship it/,
    );
    const edited = await screen.findByText(/edited IY-42\/P1/);
    expect(edited.closest("p")?.textContent).toMatch(/^Bob edited IY-42\/P1/);
  });
});
