// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TicketState } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  project,
  ticket,
  workspace,
} from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";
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
  const tl = project({ key: "TL" });
  const subject = ticket({
    projectId: tl.header.id,
    number: 42,
    priority: "HIGH",
  });
  const harness = renderTicket({
    ticket: subject,
    projects: [tl],
    workspace: ws,
  });
  await screen.findByRole("region", { name: t("ticket.activity.title") });
  return harness;
}

const priorityButton = () =>
  screen.getAllByRole("button", { name: t("ticket.property.priority") })[0];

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
    expect(harness.ticket().state.global.priority).toBe("HIGH");

    await setPriority(t("priority.low"));
    act(() =>
      harness.remote(
        harness.ticket().header.id,
        Ticket.actions.setTitle({ title: "Bob's title", at: AT }),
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
    expect(harness.ticket().state.global.priority).toBe("LOW");

    const state = harness.ticket().state.global;
    const reduce = (s: TicketState, a: Parameters<typeof Ticket.reducer>[1]) =>
      (
        Ticket.reducer(
          {
            ...harness.ticket(),
            state: { ...harness.ticket().state, global: s },
          },
          a,
        )
      ).state.global;
    const inverses = inversesOf(
      state,
      [
        Ticket.actions.setStatus({
          statusId: "tl-done",
          sortKey: "Zz",
          at: AT,
        }),
        Ticket.actions.addAssignee({ address: BOB, at: AT }),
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
        name: t("ticket.property.assignees"),
      })[0],
    );
    await userEvent.click(
      await screen.findByRole("option", { name: t("ticket.assignee.me") }),
    );
    expect(undoStack.top(harness.ticket().header.id)).toBeDefined();
    const inverse = inversesOf(
      harness.ticket().state.global,
      [Ticket.actions.addAssignee({ address: ALICE, at: AT })],
      AT,
      (s) => s,
    );
    expect(inverse).toEqual([]);
  });
});
