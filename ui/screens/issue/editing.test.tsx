// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { Issue } from "document-models/issue";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  apply,
  project,
  issue,
  workspace,
} from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";
import { AUTOSAVE_MS } from "./description-editor.js";

function paragraphText(
  el: Element | null,
  test: (text: string | null) => boolean,
) {
  return el?.tagName === "P" && test(el.textContent);
}

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const AT = "2026-12-01T10:00:00.000Z";

async function setup() {
  const ws = workspace({
    members: [
      { address: ALICE, handle: "alice" },
      { address: BOB, handle: "bob" },
    ],
  });
  let iy = project({ key: "IY" });
  iy = apply(Project, iy, [
    Project.actions.createLabel({
      id: "bug",
      name: "bug",
      color: "#ff0000",
      at: AT,
    }),
    Project.actions.setFeatures({
      features: {
        cycles: false,
        initiatives: false,
        estimates: true,
        subIssues: true,
      },
      at: AT,
    }),
  ]);
  const parent = issue({
    projectId: iy.header.id,
    title: "Parent work",
    number: 1,
  });
  const subject = issue({
    projectId: iy.header.id,
    title: "Fix login redirect",
    number: 42,
    statusId: "iy-todo",
  });
  const harness = renderIssue({
    issue: subject,
    issues: [parent],
    projects: [iy],
    workspace: ws,
  });
  await screen.findByRole("region", { name: t("issue.activity.title") });
  return { harness, parent };
}

const pick = async (property: string, option: string | RegExp) => {
  await userEvent.click(screen.getAllByRole("button", { name: property })[0]);
  await userEvent.click(await screen.findByRole("option", { name: option }));
};

const activity = () =>
  screen.getByRole("region", { name: t("issue.activity.title") });

type Row = {
  row: string;
  type: string;
  act: (ctx: Awaited<ReturnType<typeof setup>>) => Promise<void>;
  entry: string;
};

// The Editing table of 05, one row each; Cycle and Initiative are M5, Watching M6.
const ROWS: Row[] = [
  {
    row: "Title",
    type: "SET_TITLE",
    act: async () => {
      const title = screen.getByLabelText(t("issue.title"));
      await userEvent.clear(title);
      await userEvent.type(title, "Fix the login redirect{Enter}");
    },
    entry: t("issue.activity.renamed", {
      old: "Fix login redirect",
      new: "Fix the login redirect",
    }),
  },
  {
    row: "Status",
    type: "SET_STATUS",
    act: () => pick(t("issue.property.status"), "In Progress"),
    entry: t("issue.activity.moved", { from: "Todo", to: "In Progress" }),
  },
  {
    row: "Priority",
    type: "SET_PRIORITY",
    act: () => pick(t("issue.property.priority"), t("priority.high")),
    entry: t("issue.activity.set", {
      field: "priority",
      value: t("priority.high"),
    }),
  },
  {
    row: "Assignees",
    type: "ADD_ASSIGNEE",
    act: () => pick(t("issue.property.assignees"), "bob"),
    entry: t("issue.activity.assigned", { who: "bob" }),
  },
  {
    row: "Labels",
    type: "ADD_LABEL",
    act: () => pick(t("issue.property.labels"), "bug"),
    entry: t("issue.activity.labelAdded", { label: "bug" }),
  },
  {
    row: "Estimate",
    type: "SET_ESTIMATE",
    act: async () => {
      await userEvent.click(
        screen.getByRole("button", { name: t("issue.property.add") }),
      );
      await userEvent.click(
        await screen.findByRole("menuitem", {
          name: t("issue.property.estimate"),
        }),
      );
      await pick(
        t("issue.property.estimate"),
        t("issue.estimate.points", { points: 3 }),
      );
    },
    entry: t("issue.activity.set", { field: "estimate", value: "3" }),
  },
  {
    row: "Start date, due date",
    type: "SET_DATES",
    act: async () => {
      await userEvent.click(
        screen.getByRole("button", { name: t("issue.property.add") }),
      );
      await userEvent.click(
        await screen.findByRole("menuitem", {
          name: t("issue.property.dueDate"),
        }),
      );
      await userEvent.click(
        screen.getAllByRole("button", {
          name: t("issue.property.dueDate"),
        })[0],
      );
      fireEvent.change(
        await screen.findByLabelText(t("issue.property.dueDate"), {
          selector: "input",
        }),
        {
          target: { value: "2026-12-20" },
        },
      );
    },
    entry: t("issue.activity.set", { field: "due date", value: "Dec 20" }),
  },
  {
    row: "Parent",
    type: "SET_PARENT",
    act: async () => {
      await userEvent.click(
        screen.getByRole("button", { name: t("issue.property.add") }),
      );
      await userEvent.click(
        await screen.findByRole("menuitem", {
          name: t("issue.property.parent"),
        }),
      );
      await pick(t("issue.property.parent"), /IY-1 Parent work/);
    },
    entry: t("issue.activity.set", { field: "parent", value: "IY-1" }),
  },
];

describe("the Editing table of 05", () => {
  // AC 05-4
  it.each(ROWS)(
    "$row dispatches $type and the activity names Alice",
    async (row) => {
      const ctx = await setup();
      const before = ctx.harness.dispatched.length;
      await row.act(ctx);
      const sent = ctx.harness.dispatched
        .slice(before)
        .map((d) => d.action.type);
      expect(sent).toEqual([row.type]);
      const line = within(activity()).getByText((_, el) =>
        paragraphText(el, (text) => (text ?? "").includes(row.entry)),
      );
      expect(line.textContent).toMatch(/^alice /);
    },
  );

  // AC 05-4
  it("Description dispatches one SET_DESCRIPTION after the pause and the activity names Alice", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ctx = await setup();
    const before = ctx.harness.dispatched.length;
    fireEvent.click(
      screen.getByRole("button", { name: t("editor.markdownMode") }),
    );
    fireEvent.change(screen.getByLabelText(t("issue.description.label")), {
      target: { value: "Steps to reproduce" },
    });
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10));
    expect(
      ctx.harness.dispatched.slice(before).map((d) => d.action.type),
    ).toEqual(["SET_DESCRIPTION"]);
    expect(
      within(activity()).getByText((_, el) =>
        paragraphText(el, (text) =>
          (text ?? "").startsWith(`alice ${t("issue.activity.description")}`),
        ),
      ),
    ).toBeTruthy();
  });

  // AC 05-4
  it("Agent sessions: Clear dispatches CLEAR_AGENT and the activity names Alice", async () => {
    const ctx = await setup();
    ctx.harness.remote(
      ctx.harness.issue().header.id,
      Issue.actions.setAgent({
        id: "row-1",
        agentId: "agent-1",
        at: new Date().toISOString(),
      }),
      BOB,
    );
    const before = ctx.harness.dispatched.length;
    await userEvent.click(
      await screen.findByRole("button", { name: t("agentSessions.show") }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("agentSessions.clear") }),
    );
    expect(
      ctx.harness.dispatched.slice(before).map((d) => d.action.type),
    ).toEqual(["CLEAR_AGENT"]);
    expect(
      within(activity()).getByText((_, el) =>
        paragraphText(el, (text) =>
          (text ?? "").startsWith(`alice ${t("issue.activity.agentStopped")}`),
        ),
      ),
    ).toBeTruthy();
  });

  it("Watching dispatches WATCH for the signer's own address", async () => {
    const ctx = await setup();
    const before = ctx.harness.dispatched.length;
    await userEvent.click(
      screen.getByRole("button", { name: t("issue.watch.start") }),
    );
    expect(
      ctx.harness.dispatched.slice(before).map((d) => d.action),
    ).toMatchObject([{ type: "WATCH", input: { address: ALICE } }]);
  });
});
