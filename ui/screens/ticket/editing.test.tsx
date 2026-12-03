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
import { Ticket } from "document-models/ticket";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  apply,
  project,
  ticket,
  workspace,
} from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";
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
  let tl = project({ key: "TL" });
  tl = apply(Project, tl, [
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
        subTickets: true,
      },
      at: AT,
    }),
  ]);
  const parent = ticket({
    projectId: tl.header.id,
    title: "Parent work",
    number: 1,
  });
  const subject = ticket({
    projectId: tl.header.id,
    title: "Fix login redirect",
    number: 42,
    statusId: "tl-todo",
  });
  const harness = renderTicket({
    ticket: subject,
    tickets: [parent],
    projects: [tl],
    workspace: ws,
  });
  await screen.findByRole("region", { name: t("ticket.activity.title") });
  return { harness, parent };
}

const pick = async (property: string, option: string | RegExp) => {
  await userEvent.click(screen.getAllByRole("button", { name: property })[0]);
  await userEvent.click(await screen.findByRole("option", { name: option }));
};

const activity = () =>
  screen.getByRole("region", { name: t("ticket.activity.title") });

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
      const title = screen.getByLabelText(t("ticket.title"));
      await userEvent.clear(title);
      await userEvent.type(title, "Fix the login redirect{Enter}");
    },
    entry: t("ticket.activity.renamed", {
      old: "Fix login redirect",
      new: "Fix the login redirect",
    }),
  },
  {
    row: "Status",
    type: "SET_STATUS",
    act: () => pick(t("ticket.property.status"), "In Progress"),
    entry: t("ticket.activity.moved", { from: "Todo", to: "In Progress" }),
  },
  {
    row: "Priority",
    type: "SET_PRIORITY",
    act: () => pick(t("ticket.property.priority"), t("priority.high")),
    entry: t("ticket.activity.set", {
      field: "priority",
      value: t("priority.high"),
    }),
  },
  {
    row: "Assignees",
    type: "ADD_ASSIGNEE",
    act: () => pick(t("ticket.property.assignees"), "bob"),
    entry: t("ticket.activity.assigned", { who: "bob" }),
  },
  {
    row: "Labels",
    type: "ADD_LABEL",
    act: () => pick(t("ticket.property.labels"), "bug"),
    entry: t("ticket.activity.labelAdded", { label: "bug" }),
  },
  {
    row: "Estimate",
    type: "SET_ESTIMATE",
    act: async () => {
      await userEvent.click(
        screen.getByRole("button", { name: t("ticket.property.add") }),
      );
      await userEvent.click(
        await screen.findByRole("menuitem", {
          name: t("ticket.property.estimate"),
        }),
      );
      await pick(
        t("ticket.property.estimate"),
        t("ticket.estimate.points", { points: 3 }),
      );
    },
    entry: t("ticket.activity.set", { field: "estimate", value: "3" }),
  },
  {
    row: "Start date, due date",
    type: "SET_DATES",
    act: async () => {
      await userEvent.click(
        screen.getByRole("button", { name: t("ticket.property.add") }),
      );
      await userEvent.click(
        await screen.findByRole("menuitem", {
          name: t("ticket.property.dueDate"),
        }),
      );
      await userEvent.click(
        screen.getAllByRole("button", {
          name: t("ticket.property.dueDate"),
        })[0],
      );
      fireEvent.change(
        await screen.findByLabelText(t("ticket.property.dueDate"), {
          selector: "input",
        }),
        {
          target: { value: "2026-12-20" },
        },
      );
    },
    entry: t("ticket.activity.set", { field: "due date", value: "Dec 20" }),
  },
  {
    row: "Parent",
    type: "SET_PARENT",
    act: async () => {
      await userEvent.click(
        screen.getByRole("button", { name: t("ticket.property.add") }),
      );
      await userEvent.click(
        await screen.findByRole("menuitem", {
          name: t("ticket.property.parent"),
        }),
      );
      await pick(t("ticket.property.parent"), /TL-1 Parent work/);
    },
    entry: t("ticket.activity.set", { field: "parent", value: "TL-1" }),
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
      const line = within(activity()).getByText(
        (_, el) =>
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
    fireEvent.change(screen.getByLabelText(t("ticket.description.label")), {
      target: { value: "Steps to reproduce" },
    });
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10));
    expect(
      ctx.harness.dispatched.slice(before).map((d) => d.action.type),
    ).toEqual(["SET_DESCRIPTION"]);
    expect(
      within(activity()).getByText(
        (_, el) =>
          paragraphText(
            el,
            (text) =>
              (text ?? "").startsWith(
                `alice ${t("ticket.activity.description")}`,
              ),
          ),
      ),
    ).toBeTruthy();
  });

  // AC 05-4
  it("Agent: Clear dispatches CLEAR_AGENT and the activity names Alice", async () => {
    const ctx = await setup();
    ctx.harness.remote(
      ctx.harness.ticket().header.id,
      Ticket.actions.setAgent({ agentId: "agent-1", at: AT }),
      BOB,
    );
    const before = ctx.harness.dispatched.length;
    await userEvent.click(
      await screen.findByRole("button", { name: t("ticket.agent.clear") }),
    );
    expect(
      ctx.harness.dispatched.slice(before).map((d) => d.action.type),
    ).toEqual(["CLEAR_AGENT"]);
    expect(
      within(activity()).getByText(
        (_, el) =>
          paragraphText(
            el,
            (text) =>
              (text ?? "").startsWith(`alice ${t("ticket.activity.agentStopped")}`),
          ),
      ),
    ).toBeTruthy();
  });

  it("Watching dispatches WATCH for the signer's own address", async () => {
    const ctx = await setup();
    const before = ctx.harness.dispatched.length;
    await userEvent.click(
      screen.getByRole("button", { name: t("ticket.watch.start") }),
    );
    expect(
      ctx.harness.dispatched.slice(before).map((d) => d.action),
    ).toMatchObject([{ type: "WATCH", input: { address: ALICE } }]);
  });
});
