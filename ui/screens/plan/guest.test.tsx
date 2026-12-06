// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Plan } from "document-models/plan";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "../../strings/index.js";
import {
  ALICE,
  AT,
  BOB,
  apply,
  project,
  ticket,
  workspace,
} from "../testing/documents.js";
import { plan, renderPlan } from "../testing/plan-harness.js";
import { journal } from "../ticket/journal.js";

afterEach(() => {
  cleanup();
  journal.reset();
});

function world() {
  const ws = workspace({
    members: [
      { address: ALICE, handle: "alice", displayName: "Alice" },
      { address: BOB, handle: "bob", displayName: "Bob" },
    ],
  });
  const tl = project({ key: "TL" });
  const tk = ticket({ projectId: tl.header.id, number: 42 });
  let doc = plan(tk.header.id, {
    number: 1,
    body: "Intro.",
    actions: [
      Plan.actions.addPlanComment({ id: "a1", body: "Alice asks", at: AT }),
      Plan.actions.addPlanComment({ id: "a2", body: "Alice resolved", at: AT }),
    ],
  });
  doc = apply(
    Plan,
    doc,
    [
      Plan.actions.updatePlan({
        expectedRevision: 1,
        expectedRevisionId: "rev-1",
        resolveCommentIds: ["a2"],
        at: AT,
      }),
    ],
    ALICE,
  );
  doc = apply(
    Plan,
    doc,
    [Plan.actions.addPlanComment({ id: "b1", body: "Bob's note", at: AT })],
    BOB,
  );
  return { ws, tl, tk, doc };
}

const card = (text: string) =>
  screen.getByText(text).closest<HTMLElement>("[data-comment-id]")!;
const within = (element: HTMLElement) => ({
  button: (name: string) =>
    [...element.querySelectorAll("button")].find(
      (button) => button.textContent === name,
    ),
});

describe("a guest on a plan", () => {
  // AC 07-19
  it("comments, replies and deletes their own comment, and sees no edit, review status, resolve or reopen", async () => {
    const { ws, tl, tk, doc } = world();
    const h = renderPlan({
      plan: doc,
      ticket: tk,
      project: tl,
      workspace: ws,
      role: "guest",
      me: BOB,
    });
    await screen.findByText("Alice asks");

    expect(screen.queryByRole("button", { name: t("plan.edit") })).toBeNull();
    expect(screen.queryByText(t("plan.thread.resolve"))).toBeNull();
    expect(screen.queryByText(t("plan.thread.reopen"))).toBeNull();
    expect(
      screen.queryByRole("button", { name: t("plan.markReady") }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: t("plan.returnDraft") }),
    ).toBeNull();

    await userEvent.type(
      screen.getAllByLabelText(t("plan.comment.placeholder"))[0],
      "A guest comment{Meta>}{Enter}{/Meta}",
    );
    await waitFor(() =>
      expect(h.dispatched.map((action) => action.type)).toContain(
        "ADD_PLAN_COMMENT",
      ),
    );

    fireEvent.click(within(card("Alice asks")).button(t("plan.thread.reply"))!);
    await userEvent.type(
      card("Alice asks").querySelector("textarea")!,
      "A guest reply{Meta>}{Enter}{/Meta}",
    );
    await waitFor(() =>
      expect(
        h
          .plan()
          .state.global.comments.some(
            (c) => c.parentId === "a1" && c.body === "A guest reply",
          ),
      ).toBe(true),
    );

    // Only the guest's own reply in Alice's thread can be deleted.
    expect(
      [...card("Alice asks").querySelectorAll("button")].filter(
        (button) => button.textContent === t("plan.thread.delete"),
      ),
    ).toHaveLength(1);
    fireEvent.click(
      within(card("Bob's note")).button(t("plan.thread.delete"))!,
    );
    await waitFor(() =>
      expect(h.dispatched.map((action) => action.type)).toContain(
        "DELETE_PLAN_COMMENT",
      ),
    );

    expect(
      h.dispatched
        .map((action) => action.type)
        .filter(
          (type) => !["ADD_PLAN_COMMENT", "DELETE_PLAN_COMMENT"].includes(type),
        ),
    ).toEqual([]);

    await userEvent.click(
      screen.getByRole("tab", { name: new RegExp(t("plan.tabs.resolved")) }),
    );
    await screen.findByText("Alice resolved");
    expect(screen.queryByText(t("plan.thread.reopen"))).toBeNull();
  });

  it("gives a member the controls a guest lacks", async () => {
    const { ws, tl, tk, doc } = world();
    renderPlan({
      plan: doc,
      ticket: tk,
      project: tl,
      workspace: ws,
      role: "member",
      me: BOB,
    });
    await screen.findByText("Alice asks");
    expect(screen.getByRole("button", { name: t("plan.edit") })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: t("plan.markReady") }),
    ).toBeTruthy();
    expect(
      screen.getAllByText(t("plan.thread.resolve")).length,
    ).toBeGreaterThan(0);
  });
});
