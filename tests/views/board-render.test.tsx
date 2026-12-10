// @vitest-environment happy-dom
// The board as rendered on the fake index: paging a column on scroll, cells
// of 20 with swimlanes, and the "Too many groups" message.
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { t } from "../../ui/strings/index.js";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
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

const keyAt = (n: number) => `a${String(n).padStart(4, "0")}`;

function lanes() {
  const base = fixedBase("board");
  return [
    {
      id: "all",
      label: "All",
      fixedFilters: [],
      base: {
        ...base,
        display: {
          ...base.display,
          board: { ...base.display.board, subGroup: "priority" as const },
        },
      },
    },
  ];
}

describe("the board", () => {
  // AC 06-12
  it("shows every column from one issueGroups call and pages a column when it scrolls near its end", async () => {
    const index = new FakeIndexApi();
    index.rows = [
      ...Array.from({ length: 60 }, (_, i) =>
        row({ statusId: "iy-todo", sortKey: keyAt(i) }),
      ),
      row({ statusId: "iy-done", statusCategory: "COMPLETED" }),
    ];
    renderView({ index });
    const todo = await screen.findByRole("region", { name: "Todo" });
    expect(screen.getByRole("region", { name: "Done" })).toBeTruthy();
    expect(index.calls.filter((c) => c.method === "issueGroups")).toHaveLength(
      1,
    );
    expect(index.calls.some((c) => c.method === "listIssues")).toBe(false);
    const list = todo.querySelector(".overflow-y-auto")!;
    fireEvent.scroll(list, { target: { scrollTop: 4000 } });
    await waitFor(() =>
      expect(index.calls.at(-1)).toMatchObject({
        method: "listIssues",
        input: { groupKey: "status:iy-todo", after: "50" },
      }),
    );
  });

  // 06 "Board"
  it("pans when its empty space is dragged, and not when a card is", async () => {
    const index = new FakeIndexApi();
    index.rows = [row({ statusId: "iy-todo", title: "Ship the pan" })];
    renderView({ index });
    const todo = await screen.findByRole("region", { name: "Todo" });
    const board = screen.getByTestId("board");
    const sweep = (from: Element) => {
      const mouse = { pointerId: 1, pointerType: "mouse", isPrimary: true };
      fireEvent.pointerDown(from, {
        ...mouse,
        button: 0,
        buttons: 1,
        clientX: 400,
        clientY: 300,
      });
      fireEvent.pointerMove(document, {
        ...mouse,
        buttons: 1,
        clientX: 300,
        clientY: 300,
      });
      const panning = board.hasAttribute("data-panning");
      fireEvent.pointerUp(document, { ...mouse, clientX: 300, clientY: 300 });
      return panning;
    };

    expect(sweep(await screen.findByTestId("issue-card"))).toBe(false);
    expect(board.scrollLeft).toBe(0);
    expect(sweep(todo.querySelector("header")!)).toBe(true);
    expect(board.scrollLeft).toBe(100);
  });

  it("keeps the gap between cards when live changes add issues above them", async () => {
    const index = new FakeIndexApi();
    index.rows = [row({ sortKey: "a5" })];
    renderView({ index });
    const cards = () => screen.getAllByTestId("issue-card");
    await waitFor(() => expect(cards()).toHaveLength(1));
    for (const sortKey of ["a4", "a3", "a2"]) {
      const added = row({ sortKey });
      index.rows = [...index.rows, added];
      act(() =>
        index.push({
          cursor: sortKey,
          changes: [{ kind: "ISSUE", id: added.id, projectId: "project-iy" }],
          reset: false,
        }),
      );
      await waitFor(() => expect(cards()[0].dataset.issue).toBe(added.key));
    }
    // stubLayout makes every card 800 px tall; the column's gap is 8 px.
    expect(cards().map((card) => card.parentElement!.style.transform)).toEqual(
      [0, 808, 1616, 2424].map((y) => `translateY(${y}px)`),
    );
  });

  // AC 06-32
  it("asks for 20 cards per lane cell and shows the message when the grouping has too many cells", async () => {
    const index = new FakeIndexApi();
    index.rows = [row({ priority: "HIGH" }), row({ priority: "LOW" })];
    const first = renderView({ index, fixed: lanes() });
    await screen.findAllByRole("region", { name: "Todo" });
    expect(
      (index.calls[0].input as { firstPerGroup: number }).firstPerGroup,
    ).toBe(20);
    expect(screen.getByRole("button", { name: /High/ })).toBeTruthy();
    first.unmount();
    index.groupLimit = 1;
    renderView({ index, fixed: lanes() });
    expect(
      await screen.findByText(t("views.state.tooManyGroups")),
    ).toBeTruthy();
  });
});
