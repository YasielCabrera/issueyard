// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { findTicket, type TicketDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  apply,
  project,
  signed,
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

const AT = "2026-12-01T10:00:00.000Z";

function projects() {
  const tl = apply(Project, project({ key: "TL" }), [
    Project.actions.createLabel({
      id: "tl-bug",
      name: "bug",
      color: "#ff0000",
      at: AT,
    }),
    Project.actions.createLabel({
      id: "tl-ui",
      name: "ui",
      color: "#00ff00",
      at: AT,
    }),
    Project.actions.updateStatus({ id: "tl-in-review", name: "QA", at: AT }),
  ]);
  const ops = apply(Project, project({ key: "OPS" }), [
    Project.actions.createLabel({
      id: "ops-bug",
      name: "Bug",
      color: "#ff0000",
      at: AT,
    }),
  ]);
  return { tl, ops };
}

describe("move to another project", () => {
  // AC 05-20
  it("moves TL-42 with its two sub-tickets, maps statuses and labels as previewed, and TL-42 then opens the moved ticket", async () => {
    const { tl, ops } = projects();
    let parent = ticket({
      projectId: tl.header.id,
      number: 42,
      statusId: "tl-in-review",
    });
    parent = apply(Ticket, parent, [
      Ticket.actions.addLabel({ labelId: "tl-bug", at: AT }),
      Ticket.actions.addLabel({ labelId: "tl-ui", at: AT }),
    ]);
    const children = [1, 2].map((n) =>
      apply(Ticket, ticket({ projectId: tl.header.id, number: 42 + n }), [
        Ticket.actions.setParent({ parentId: parent.header.id, at: AT }),
      ]),
    );
    const h = renderTicket({
      ticket: parent,
      tickets: children,
      projects: [tl, ops],
      workspace: workspace(),
      role: "member",
    });
    await userEvent.click(
      await screen.findByRole("button", { name: t("ticket.menu") }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: t("ticket.move.open") }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain(
      t("ticket.move.subtree", { count: 2 }),
    );
    await userEvent.click(
      within(dialog).getByRole("combobox", { name: t("ticket.move.target") }),
    );
    await userEvent.click(await screen.findByRole("option", { name: /OPS/ }));
    expect(within(dialog).getByTestId("move-status").textContent).toContain(
      t("ticket.move.byDefault", { status: "In Progress" }),
    );
    expect(dialog.textContent).toContain(
      t("ticket.move.dropped", { labels: "ui" }),
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: t("ticket.move.submit") }),
    );
    await waitFor(() =>
      expect(
        h.dispatched.filter((d) => d.action.type === "MOVE_TO_PROJECT"),
      ).toHaveLength(3),
    );
    const moved = h.tickets().find((x) => x.header.id === parent.header.id)!;
    expect(moved.state.global).toMatchObject({
      projectId: ops.header.id,
      statusId: "ops-in-progress",
      labelIds: ["ops-bug"],
    });
    for (const child of h
      .tickets()
      .filter((x) => x.header.id !== parent.header.id)) {
      expect(child.state.global).toMatchObject({
        projectId: ops.header.id,
        parentId: parent.header.id,
      });
    }
    expect(findTicket("TL-42", h.tickets(), [tl, ops])?.header.id).toBe(
      parent.header.id,
    );
  });

  // AC 05-33
  it("leaves TL-42 in formerNumbers, and a device that receives the ticket only after the move opens it from TL-42 locally", () => {
    const { tl, ops } = projects();
    const moved = Ticket.reducer(
      ticket({ projectId: tl.header.id, number: 42 }),
      signed(
        Ticket.actions.moveToProject({
          projectId: ops.header.id,
          statusId: "ops-todo",
          labelIds: [],
          at: AT,
        }),
      ),
    );
    expect(moved.state.global.formerNumbers).toEqual([
      { projectId: tl.header.id, number: 42, reason: "MOVED" },
    ]);
    const secondDevice = [structuredClone(moved)];
    expect(findTicket("TL-42", secondDevice, [tl, ops])?.header.id).toBe(
      moved.header.id,
    );
  });
});

describe("limits", () => {
  // AC 05-5
  it("refuses dates out of order and an 11th assignee, and the pickers prevent both", async () => {
    const { tl } = projects();
    let subject = ticket({ projectId: tl.header.id, number: 1 });
    const outOfOrder = Ticket.reducer(
      subject,
      signed(
        Ticket.actions.setDates({
          startDate: "2026-12-10",
          dueDate: "2026-12-01",
          at: AT,
        }),
      ),
    );
    expect(
      (outOfOrder.operations.global.at(-1) as { errorCode?: string }).errorCode,
    ).toBe("DATES_OUT_OF_ORDER");
    const ten = Array.from(
      { length: 10 },
      (_, i) => `0x${String(i + 1).padStart(40, "0")}`,
    );
    subject = apply(Ticket, subject, [
      ...ten.map((address) => Ticket.actions.addAssignee({ address, at: AT })),
      Ticket.actions.setDates({
        startDate: "2026-12-05",
        dueDate: "2026-12-20",
        at: AT,
      }),
    ]);
    const eleventh = Ticket.reducer(
      subject,
      signed(Ticket.actions.addAssignee({ address: BOB, at: AT })),
    );
    expect(
      (eleventh.operations.global.at(-1) as { errorCode?: string }).errorCode,
    ).toBe("ASSIGNEE_LIMIT");

    const h = renderTicket({
      ticket: subject,
      projects: [tl],
      workspace: workspace({
        members: [
          { address: ALICE, handle: "alice" },
          { address: BOB, handle: "bob" },
        ],
      }),
    });
    await userEvent.click(
      (
        await screen.findAllByRole("button", {
          name: t("ticket.property.assignees"),
        })
      )[0],
    );
    expect(
      (await screen.findByRole("option", { name: "bob" })).getAttribute(
        "aria-disabled",
      ),
    ).toBe("true");
    expect(
      screen.getByText(t("ticket.assignee.limit", { limit: 10 })),
    ).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(
      screen.getAllByRole("button", { name: t("ticket.property.dueDate") })[0],
    );
    const due = await screen.findByLabelText(t("ticket.property.dueDate"), {
      selector: "input",
    });
    expect(due.getAttribute("min")).toBe("2026-12-05");
    expect(h.dispatched).toHaveLength(0);
  });
});
