// @vitest-environment happy-dom
// The board as rendered on the fake index: paging a column on scroll, cells
// of 20 with swimlanes, and the "Too many groups" message.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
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
  it("shows every column from one ticketGroups call and pages a column when it scrolls near its end", async () => {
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
    expect(index.calls.filter((c) => c.method === "ticketGroups")).toHaveLength(
      1,
    );
    expect(index.calls.some((c) => c.method === "listTickets")).toBe(false);
    const list = todo.querySelector(".overflow-y-auto")!;
    fireEvent.scroll(list, { target: { scrollTop: 4000 } });
    await waitFor(() =>
      expect(index.calls.at(-1)).toMatchObject({
        method: "listTickets",
        input: { groupKey: "status:iy-todo", after: "50" },
      }),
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
