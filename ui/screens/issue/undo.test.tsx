// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Issue } from "document-models/issue";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { IssueState } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, BOB, project, issue, workspace } from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";
import { inversesOf, undoStack } from "./undo.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
beforeEach(() => undoStack.clear());
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";

async function setup() {
  const ws = workspace({
    members: [
      { address: ALICE, handle: "alice" },
      { address: BOB, handle: "bob" },
    ],
  });
  const iy = project({ key: "IY" });
  const subject = issue({
    projectId: iy.header.id,
    number: 42,
    priority: "HIGH",
  });
  const harness = renderIssue({
    issue: subject,
    projects: [iy],
    workspace: ws,
  });
  await screen.findByRole("region", { name: t("issue.activity.title") });
  return harness;
}

const priorityButton = () =>
  screen.getAllByRole("button", { name: t("issue.property.priority") })[0];

async function setPriority(label: string) {
  await userEvent.click(priorityButton());
  await userEvent.click(await screen.findByRole("option", { name: label }));
}

describe("undo", () => {
  // AC 05-23
  it("restores the previous priority with a new SET_PRIORITY, is off after another person's change, and inverts a two-operation gesture in reverse order", async () => {
    const harness = await setup();
    await setPriority(t("priority.urgent"));
    const before = harness.dispatched.length;
    await act(async () => {
      fireEvent.keyDown(window, { key: "z", metaKey: true });
      await Promise.resolve();
    });
    expect(harness.dispatched.slice(before).map((d) => d.action)).toMatchObject(
      [{ type: "SET_PRIORITY", input: { priority: "HIGH" } }],
    );
    expect(harness.issue().state.global.priority).toBe("HIGH");

    await setPriority(t("priority.low"));
    act(() =>
      harness.remote(
        harness.issue().header.id,
        Issue.actions.setTitle({ title: "Bob's title", at: AT }),
        BOB,
      ),
    );
    const blocked = harness.dispatched.length;
    await act(async () => {
      fireEvent.keyDown(window, { key: "z", metaKey: true });
      await Promise.resolve();
    });
    expect(harness.dispatched.slice(blocked).map((d) => d.action.type)).toEqual(
      [],
    );
    expect(harness.issue().state.global.priority).toBe("LOW");

    const state = harness.issue().state.global;
    const reduce = (s: IssueState, a: Parameters<typeof Issue.reducer>[1]) =>
      Issue.reducer(
        {
          ...harness.issue(),
          state: { ...harness.issue().state, global: s },
        },
        a,
      ).state.global;
    const inverses = inversesOf(
      state,
      [
        Issue.actions.setStatus({
          statusId: "iy-done",
          sortKey: "Zz",
          at: AT,
        }),
        Issue.actions.addAssignee({ address: BOB, at: AT }),
      ],
      AT,
      reduce,
    );
    expect(inverses.map((a) => a.type)).toEqual([
      "REMOVE_ASSIGNEE",
      "SET_STATUS",
    ]);
    expect(inverses[1]).toMatchObject({
      input: { statusId: state.statusId, sortKey: state.sortKey },
    });
  });

  it("isn't recorded for a no-op add, so nothing is undone", async () => {
    const harness = await setup();
    await userEvent.click(
      screen.getAllByRole("button", {
        name: t("issue.property.assignees"),
      })[0],
    );
    await userEvent.click(
      await screen.findByRole("option", { name: t("issue.assignee.me") }),
    );
    expect(undoStack.top(harness.issue().header.id)).toBeDefined();
    const inverse = inversesOf(
      harness.issue().state.global,
      [Issue.actions.addAssignee({ address: ALICE, at: AT })],
      AT,
      (s) => s,
    );
    expect(inverse).toEqual([]);
  });
});
