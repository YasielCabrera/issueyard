// @vitest-environment happy-dom
// Nested sub-tickets and relation rows (06 "Sub-ticket rows", "Board",
// "Table"), on the fake index.
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import type { ListLayout } from "../../ui/screens/views/model/display.js";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
import type { FixedView } from "../../ui/screens/views/view-screen.js";
import { t } from "../../ui/strings/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { row } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
});

function tab(
  layout: ListLayout,
  list: { separate: boolean; nested: boolean; showRelations?: boolean },
): FixedView[] {
  const base = fixedBase("board");
  return [
    {
      id: "all",
      label: "All",
      fixedFilters: [],
      base: {
        ...base,
        layout,
        display: {
          ...base.display,
          [layout]: {
            ...base.display[layout],
            subTickets: {
              separate: list.separate,
              nested: list.nested,
              collapsed: false,
            },
            showRelations: list.showRelations ?? false,
          },
        },
      },
    },
  ];
}

/** A parent with three children, of which only the first matches the filters. */
function family() {
  const index = new FakeIndexApi();
  const parent = row({ title: "Parent", childCount: 3, childDoneCount: 1 });
  const chain = [{ id: parent.id, key: parent.key, title: parent.title }];
  const kids = ["Kid one", "Kid two", "Kid three"].map((title, i) =>
    row({
      title,
      parentId: parent.id,
      parentChain: chain,
      sortKey: `b${i}`,
    }),
  );
  index.rows = [parent, ...kids];
  index.unmatched = new Set([kids[1].id, kids[2].id]);
  return { index, parent, kids };
}

const cards = () =>
  screen.getAllByTestId("ticket-card").map((c) => c.dataset.ticket);

describe("the sub-ticket table of 06", () => {
  // AC 06-33
  it.each([
    { separate: true, nested: false, shown: 2, nestedList: false },
    { separate: true, nested: true, shown: 2, nestedList: true },
    { separate: false, nested: true, shown: 1, nestedList: true },
    { separate: false, nested: false, shown: 1, nestedList: false },
  ])(
    "separate $separate, nested $nested: $shown cards, nested list $nestedList",
    async ({ separate, nested, shown, nestedList }) => {
      const { index, parent, kids } = family();
      renderView({ index, fixed: tab("board", { separate, nested }) });
      await screen.findAllByTestId("ticket-card");
      expect(cards()).toEqual([parent.key, kids[0].key].slice(0, shown));
      const card = screen.getByRole("button", { name: /Parent/ });
      if (!nestedList) {
        expect(within(card).queryByTestId("nested-children")).toBeNull();
        expect(within(card).getByText("1/3")).toBeTruthy();
        return;
      }
      await waitFor(() =>
        expect(
          within(card)
            .getAllByTestId("nested-child")
            .map((c) => c.dataset.ticket),
        ).toEqual(kids.map((k) => k.key)),
      );
      expect(
        within(card).getByRole("progressbar", {
          name: t("views.tree.progress", { done: 1, total: 3 }),
        }),
      ).toBeTruthy();
    },
  );
});

describe("relation rows", () => {
  it("lists blocking and duplicate relations on cards and every relation as table sub-rows", async () => {
    const index = new FakeIndexApi();
    const blocked = row({ title: "Blocked one", relationCount: 2 });
    const blocker = row({ title: "Blocker", relationCount: 1 });
    const related = row({ title: "Related", relationCount: 1 });
    index.rows = [blocked, blocker, related];
    const ref = (r: typeof blocked) => ({
      id: r.id,
      key: r.key,
      title: r.title,
    });
    index.relations = [
      {
        id: "rel-1",
        kind: "BLOCKS",
        source: ref(blocker),
        target: ref(blocked),
        sourceStatusCategory: "UNSTARTED",
        targetStatusCategory: "UNSTARTED",
      },
      {
        id: "rel-2",
        kind: "RELATES",
        source: ref(blocked),
        target: ref(related),
        sourceStatusCategory: "UNSTARTED",
        targetStatusCategory: "UNSTARTED",
      },
    ];
    const board = renderView({
      index,
      fixed: tab("board", {
        separate: true,
        nested: false,
        showRelations: true,
      }),
    });
    const card = await screen.findByRole("button", { name: /Blocked one/ });
    const lines = await within(card).findByTestId("relation-rows");
    expect(lines.textContent).toBe(
      `${t("views.relation.blockedBy")}${blocker.key}${blocker.title}`,
    );
    board.unmount();
    renderView({
      index,
      fixed: tab("table", {
        separate: true,
        nested: false,
        showRelations: true,
      }),
    });
    await waitFor(() =>
      expect(
        screen.getAllByTestId("relation-row").map((r) => r.textContent),
      ).toEqual([
        `${t("views.relation.blockedBy")}${blocker.key}${blocker.title}`,
        `${t("views.relation.relatedTo")}${related.key}${related.title}`,
        `${t("views.relation.blocks")}${blocked.key}${blocked.title}`,
        `${t("views.relation.relatedTo")}${blocked.key}${blocked.title}`,
      ]),
    );
  });

  it("indents a parent's children under it in the table", async () => {
    const { index, kids } = family();
    renderView({
      index,
      fixed: tab("table", { separate: false, nested: true }),
    });
    await waitFor(() =>
      expect(
        screen.getAllByTestId("nested-row").map((r) => r.dataset.ticket),
      ).toEqual(kids.map((k) => k.key)),
    );
  });
});
