// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { Issue } from "document-models/issue";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { findIssue, type IssueDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  apply,
  project,
  signed,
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

const AT = "2026-12-01T10:00:00.000Z";

function projects() {
  const iy = apply(Project, project({ key: "IY" }), [
    Project.actions.createLabel({
      id: "iy-bug",
      name: "bug",
      color: "#ff0000",
      at: AT,
    }),
    Project.actions.createLabel({
      id: "iy-ui",
      name: "ui",
      color: "#00ff00",
      at: AT,
    }),
    Project.actions.updateStatus({ id: "iy-in-review", name: "QA", at: AT }),
  ]);
  const ops = apply(Project, project({ key: "OPS" }), [
    Project.actions.createLabel({
      id: "ops-bug",
      name: "Bug",
      color: "#ff0000",
      at: AT,
    }),
  ]);
  return { iy, ops };
}

describe("move to another project", () => {
  // AC 05-20
  it("moves IY-42 with its two sub-issues, maps statuses and labels as previewed, and IY-42 then opens the moved issue", async () => {
    const { iy, ops } = projects();
    let parent = issue({
      projectId: iy.header.id,
      number: 42,
      statusId: "iy-in-review",
    });
    parent = apply(Issue, parent, [
      Issue.actions.addLabel({ labelId: "iy-bug", at: AT }),
      Issue.actions.addLabel({ labelId: "iy-ui", at: AT }),
    ]);
    const children = [1, 2].map((n) =>
      apply(Issue, issue({ projectId: iy.header.id, number: 42 + n }), [
        Issue.actions.setParent({ parentId: parent.header.id, at: AT }),
      ]),
    );
    const h = renderIssue({
      issue: parent,
      issues: children,
      projects: [iy, ops],
      workspace: workspace(),
      role: "member",
    });
    await userEvent.click(
      await screen.findByRole("button", { name: t("issue.menu") }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: t("issue.move.open") }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain(t("issue.move.subtree", { count: 2 }));
    await userEvent.click(
      within(dialog).getByRole("combobox", { name: t("issue.move.target") }),
    );
    await userEvent.click(await screen.findByRole("option", { name: /OPS/ }));
    expect(within(dialog).getByTestId("move-status").textContent).toContain(
      t("issue.move.byDefault", { status: "In Progress" }),
    );
    expect(dialog.textContent).toContain(
      t("issue.move.dropped", { labels: "ui" }),
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: t("issue.move.submit") }),
    );
    await waitFor(() =>
      expect(
        h.dispatched.filter((d) => d.action.type === "MOVE_TO_PROJECT"),
      ).toHaveLength(3),
    );
    const moved = h.issues().find((x) => x.header.id === parent.header.id)!;
    expect(moved.state.global).toMatchObject({
      projectId: ops.header.id,
      statusId: "ops-in-progress",
      labelIds: ["ops-bug"],
    });
    for (const child of h
      .issues()
      .filter((x) => x.header.id !== parent.header.id)) {
      expect(child.state.global).toMatchObject({
        projectId: ops.header.id,
        parentId: parent.header.id,
      });
    }
    expect(findIssue("IY-42", h.issues(), [iy, ops])?.header.id).toBe(
      parent.header.id,
    );
  });

  // AC 05-33
  it("leaves IY-42 in formerNumbers, and a device that receives the issue only after the move opens it from IY-42 locally", () => {
    const { iy, ops } = projects();
    const moved = Issue.reducer(
      issue({ projectId: iy.header.id, number: 42 }),
      signed(
        Issue.actions.moveToProject({
          projectId: ops.header.id,
          statusId: "ops-todo",
          labelIds: [],
          at: AT,
        }),
      ),
    );
    expect(moved.state.global.formerNumbers).toEqual([
      { projectId: iy.header.id, number: 42, reason: "MOVED" },
    ]);
    const secondDevice = [structuredClone(moved)];
    expect(findIssue("IY-42", secondDevice, [iy, ops])?.header.id).toBe(
      moved.header.id,
    );
  });
});

describe("limits", () => {
  // AC 05-5
  it("refuses dates out of order and an 11th assignee, and the pickers prevent both", async () => {
    const { iy } = projects();
    let subject = issue({ projectId: iy.header.id, number: 1 });
    const outOfOrder = Issue.reducer(
      subject,
      signed(
        Issue.actions.setDates({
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
    subject = apply(Issue, subject, [
      ...ten.map((address) => Issue.actions.addAssignee({ address, at: AT })),
      Issue.actions.setDates({
        startDate: "2026-12-05",
        dueDate: "2026-12-20",
        at: AT,
      }),
    ]);
    const eleventh = Issue.reducer(
      subject,
      signed(Issue.actions.addAssignee({ address: BOB, at: AT })),
    );
    expect(
      (eleventh.operations.global.at(-1) as { errorCode?: string }).errorCode,
    ).toBe("ASSIGNEE_LIMIT");

    const h = renderIssue({
      issue: subject,
      projects: [iy],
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
          name: t("issue.property.assignees"),
        })
      )[0],
    );
    expect(
      (await screen.findByRole("option", { name: "bob" })).getAttribute(
        "aria-disabled",
      ),
    ).toBe("true");
    expect(
      screen.getByText(t("issue.assignee.limit", { limit: 10 })),
    ).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(
      screen.getAllByRole("button", { name: t("issue.property.dueDate") })[0],
    );
    const due = await screen.findByLabelText(t("issue.property.dueDate"), {
      selector: "input",
    });
    expect(due.getAttribute("min")).toBe("2026-12-05");
    expect(h.dispatched).toHaveLength(0);
  });
});
