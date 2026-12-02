// @vitest-environment happy-dom
// Move to project and Delete from the bulk bar and the context menu (05
// "Move to another project", "Delete"; 06 "Selection and bulk edit").
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  canDelete,
  planMove,
} from "../../ui/screens/views/actions/move-plan.js";
import { t } from "../../ui/strings/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { BOB, OPS, row, workspace } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { reactor, resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
});

describe("planning a move", () => {
  it("maps statuses by name or to the default of the category, drops unknown labels, and moves children after parents", () => {
    const parent = row({ statusId: "tl-review", labelIds: ["tl-bug"] });
    const child = row({
      parentId: parent.id,
      parentChain: [{ id: parent.id, key: parent.key, title: parent.title }],
      statusId: "tl-todo",
    });
    const plan = planMove([parent], [child], OPS, workspace);
    expect(plan.tickets.map((r) => r.id)).toEqual([parent.id, child.id]);
    expect(
      plan.statuses.map((m) => [m.from?.name, m.to.name, m.byDefault]),
    ).toEqual([
      ["In Review", "In Progress", true],
      ["Todo", "Todo", false],
    ]);
    expect(plan.dropped.map((l) => l.name)).toEqual(["Bug"]);
    expect(plan.linked).toEqual([]);
  });

  it("refuses a subtree with a GitHub-linked ticket and lets only creators and admins delete", () => {
    const linked = row({ source: "GITHUB", githubNumber: 7 });
    expect(planMove([linked], [], OPS, workspace).linked).toEqual([linked]);
    expect(canDelete(row(), workspace)).toBe(true);
    expect(canDelete(row({ createdBy: BOB }), workspace)).toBe(false);
    expect(
      canDelete(row({ createdBy: BOB }), { ...workspace, role: "admin" }),
    ).toBe(true);
    expect(canDelete(linked, { ...workspace, role: "admin" })).toBe(false);
  });
});

async function selectCards(
  index: FakeIndexApi,
  keys: string[],
  folders?: Map<string, { root?: string; tickets?: string }>,
) {
  renderView({ index, folders });
  for (const key of keys) {
    const card = await screen.findByRole("button", { name: new RegExp(key) });
    fireEvent.click(card, { ctrlKey: true });
  }
  return screen.findByTestId("bulk-bar");
}

describe("moving tickets to another project", () => {
  it("moves the selection and its sub-tickets with one MOVE_TO_PROJECT each, into the target's tickets folder", async () => {
    const index = new FakeIndexApi();
    const a = row({ title: "Alpha", childCount: 1 });
    const b = row({ title: "Beta" });
    const child = row({
      title: "Child",
      parentId: a.id,
      parentChain: [{ id: a.id, key: a.key, title: a.title }],
    });
    index.rows = [a, b, child];
    index.unmatched = new Set([child.id]);
    const bar = await selectCards(
      index,
      ["Alpha", "Beta"],
      new Map([[OPS.id, { root: "f-ops", tickets: "f-ops-t" }]]),
    );
    fireEvent.click(within(bar).getByText(t("views.move.menu")));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(t("views.move.subtree", { count: 1 }));
    fireEvent.click(within(dialog).getByText(t("views.move.confirm")));
    await waitFor(() => expect(reactor.writes).toHaveLength(3));
    expect(reactor.writes.map((w) => w.documentId)).toEqual([
      a.id,
      b.id,
      child.id,
    ]);
    expect(reactor.writes[2].actions[0]).toMatchObject({
      type: "MOVE_TO_PROJECT",
      input: { projectId: OPS.id, statusId: "ops-todo", parentId: a.id },
    });
    expect(reactor.moves.map((m) => m.folderId)).toEqual([
      "f-ops-t",
      "f-ops-t",
      "f-ops-t",
    ]);
  });
});

describe("deleting tickets", () => {
  it("deletes only the deletable tickets of a mixed selection, through the index", async () => {
    const index = new FakeIndexApi();
    const mine = row({ title: "Mine" });
    const linked = row({ title: "Linked", source: "GITHUB", githubNumber: 4 });
    index.rows = [mine, linked];
    const bar = await selectCards(index, ["Mine", "Linked"]);
    fireEvent.click(within(bar).getByText(t("views.deleteTickets.menu")));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByTestId("delete-mixed").textContent).toBe(
      `${t("views.deleteTickets.some", { count: 1, total: 2 })} ${t("views.deleteTickets.linked", { count: 1 })}`,
    );
    fireEvent.click(within(dialog).getByText(t("views.deleteTickets.confirm")));
    await waitFor(() =>
      expect(
        index.calls.filter((c) => c.method === "deleteWorkspaceDocument"),
      ).toEqual([
        {
          method: "deleteWorkspaceDocument",
          input: { workspaceId: "workspace-1", documentId: mine.id },
        },
      ]),
    );
  });

  // AC 06-17
  it("offers Move and Delete in the context menu, acting on every selected ticket", async () => {
    const index = new FakeIndexApi();
    index.rows = [row({ title: "One" }), row({ title: "Two" })];
    await selectCards(index, ["One", "Two"]);
    fireEvent.contextMenu(screen.getByRole("button", { name: /One/ }));
    const menu = await screen.findByRole("menu");
    fireEvent.click(within(menu).getByText(t("views.deleteTickets.menu")));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(t("views.deleteTickets.many", { count: 2 })),
    ).toBeTruthy();
  });
});
