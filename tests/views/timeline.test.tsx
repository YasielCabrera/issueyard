// @vitest-environment happy-dom
// The timeline layout (06 "Timeline"): bars and diamonds drag by whole days,
// and each drag is one SET_DATES.
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { toast } from "sonner";
import { t } from "../../ui/strings/index.js";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { row } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { reactor, resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => {
  stubLayout();
  // The first render of a view is slow on a busy machine.
  configure({ asyncUtilTimeout: 10_000 });
});
afterEach(() => {
  cleanup();
  resetReactor();
});

const PX = 32;
const fixed = [
  {
    id: "all",
    label: "All",
    fixedFilters: [],
    base: { ...fixedBase("board"), layout: "timeline" as const },
  },
];

async function setup() {
  const index = new FakeIndexApi();
  const bar = row({
    title: "Both dates",
    startDate: "2026-12-07",
    dueDate: "2026-12-11",
  });
  const diamond = row({ title: "One date", dueDate: "2026-12-14" });
  const bare = row({ title: "No dates" });
  index.rows = [bar, diamond, bare];
  for (const r of index.rows) reactor.seed(r);
  renderView({ index, fixed });
  await screen.findByTestId("timeline");
  return { bar, diamond, bare, index };
}

const left = (id: string) =>
  Number.parseInt(screen.getByTestId(`timeline-item-${id}`).style.left, 10);

const drag = (element: HTMLElement, from: number, to: number) => {
  fireEvent.pointerDown(element, { clientX: from });
  fireEvent.pointerMove(element, { clientX: to });
  fireEvent.pointerUp(element);
};

const datesOf = (documentId: string) => {
  const write = reactor.writes.find((w) => w.documentId === documentId);
  return write?.actions.map((a) => [a.type, a.input]);
};

describe("timeline", () => {
  // AC 06-23
  it("shifts both dates of a bar by whole days with one SET_DATES", async () => {
    const { bar } = await setup();
    drag(
      await screen.findByTestId(`timeline-item-${bar.id}`),
      300,
      300 + PX * 3 + 10,
    );
    await waitFor(() => expect(reactor.writes).toHaveLength(1));
    expect(datesOf(bar.id)).toEqual([
      [
        "SET_DATES",
        expect.objectContaining({
          startDate: "2026-12-10",
          dueDate: "2026-12-14",
        }),
      ],
    ]);
  });

  // AC 06-23
  it("changes only the dragged end, and refuses to cross the other end", async () => {
    const { bar } = await setup();
    const edge = await screen.findByTestId(`timeline-edge-dueDate-${bar.id}`);
    const item = screen.getByTestId(`timeline-item-${bar.id}`);
    fireEvent.pointerDown(edge, { clientX: 500 });
    fireEvent.pointerMove(item, { clientX: 500 + PX * 2 });
    fireEvent.pointerUp(item);
    await waitFor(() => expect(reactor.writes).toHaveLength(1));
    expect(datesOf(bar.id)).toEqual([
      [
        "SET_DATES",
        expect.objectContaining({
          startDate: "2026-12-07",
          dueDate: "2026-12-13",
        }),
      ],
    ]);
    const crossing = screen.getByTestId(`timeline-edge-startDate-${bar.id}`);
    fireEvent.pointerDown(crossing, { clientX: 500 });
    fireEvent.pointerMove(item, { clientX: 500 + PX * 9 });
    fireEvent.pointerUp(item);
    expect(reactor.writes).toHaveLength(1);
  });

  // AC 06-23
  it("moves the date of a diamond", async () => {
    const { diamond } = await setup();
    drag(
      await screen.findByTestId(`timeline-item-${diamond.id}`),
      100,
      100 - PX * 2,
    );
    await waitFor(() => expect(reactor.writes).toHaveLength(1));
    expect(datesOf(diamond.id)).toEqual([
      [
        "SET_DATES",
        expect.objectContaining({ startDate: null, dueDate: "2026-12-12" }),
      ],
    ]);
  });

  // AC 06-23
  it("folds tickets without dates, and a drag across an empty track sets both dates", async () => {
    const { bare } = await setup();
    fireEvent.click(
      await screen.findByRole("button", { name: /1 without dates/ }),
    );
    const track = await screen.findByTestId(`timeline-empty-${bare.id}`);
    fireEvent.pointerDown(track, { clientX: 640 });
    fireEvent.pointerMove(track, { clientX: 640 + PX * 4 });
    fireEvent.pointerUp(track);
    await waitFor(() => expect(reactor.writes).toHaveLength(1));
    const [[type, input]] = datesOf(bare.id)!;
    expect(type).toBe("SET_DATES");
    const { startDate, dueDate } = input as {
      startDate: string;
      dueDate: string;
    };
    expect(startDate < dueDate).toBe(true);
    expect((Date.parse(dueDate) - Date.parse(startDate)) / 86_400_000).toBe(4);
  });

  // AC 06-23
  it("asks the index for the visible window and for the undated count, and shows nothing outside the window", async () => {
    const { index } = await setup();
    const far = row({ title: "Far away", dueDate: "2031-01-01" });
    index.rows.push(far);
    reactor.seed(far);
    act(() =>
      index.push({
        cursor: "1",
        reset: false,
        changes: [{ kind: "TICKET", id: far.id, projectId: far.projectId }],
      }),
    );
    await waitFor(() =>
      expect(
        index.calls.filter((c) => c.method === "listTickets").length,
      ).toBeGreaterThan(1),
    );
    expect(screen.queryByTestId(`timeline-item-${far.id}`)).toBeNull();
    const listed = index.calls.find((c) => c.method === "listTickets")!
      .input as { query: { dateWindow: { field: string } } };
    expect(listed.query.dateWindow.field).toBe("SPAN");
    const grouped = index.calls.find((c) => c.method === "ticketGroups")!
      .input as { query: { filters: unknown } };
    expect(JSON.stringify(grouped.query.filters)).toContain("is_not_set");
    expect(
      screen.getByRole("button", { name: /1 without dates/ }),
    ).toBeTruthy();
  });

  // AC 06-23
  it("shows other members' changes when the index reports them", async () => {
    const { bar, index } = await setup();
    const before = left(bar.id);
    index.rows = index.rows.map((r) =>
      r.id === bar.id
        ? {
            ...r,
            startDate: "2026-12-10",
            dueDate: "2026-12-14",
            headOperationIndex: 4,
          }
        : r,
    );
    act(() =>
      index.push({
        cursor: "2",
        reset: false,
        changes: [{ kind: "TICKET", id: bar.id, projectId: bar.projectId }],
      }),
    );
    await waitFor(() => expect(left(bar.id)).toBe(before + PX * 3));
  });

  // AC 06-23
  it("moves the bar at once, back again on Undo, and back when the write fails", async () => {
    const { bar } = await setup();
    toast.dismiss();
    const before = left(bar.id);
    const item = await screen.findByTestId(`timeline-item-${bar.id}`);
    drag(item, 300, 300 + PX * 3);
    await waitFor(() => expect(left(bar.id)).toBe(before + PX * 3));
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() => expect(left(bar.id)).toBe(before));
    expect(reactor.typesFor(bar.id)).toEqual(["SET_DATES", "SET_DATES"]);
    reactor.failWith = "StaleRevision";
    drag(screen.getByTestId(`timeline-item-${bar.id}`), 300, 300 + PX * 2);
    await screen.findByText(t("views.bulk.failed", { count: 1 }));
    expect(left(bar.id)).toBe(before);
  }, 30_000);

  // 06 "Timeline"
  it("opens scrolled to today and returns there on Today", async () => {
    await setup();
    const scroller = screen.getByTestId("timeline");
    expect(scroller.scrollLeft).toBeGreaterThan(0);
    const opened = scroller.scrollLeft;
    scroller.scrollLeft = 0;
    fireEvent.click(
      screen.getByRole("button", { name: t("views.timeline.today") }),
    );
    expect(scroller.scrollLeft).toBe(opened);
  });

  // 06 "Drag and drop"
  it("captures the pointer for a drag", async () => {
    const { bar } = await setup();
    const capture = vi.fn();
    HTMLElement.prototype.setPointerCapture = capture;
    fireEvent.pointerDown(
      await screen.findByTestId(`timeline-item-${bar.id}`),
      {
        clientX: 300,
        pointerId: 7,
      },
    );
    expect(capture).toHaveBeenCalledWith(7);
  });

  // 06 "Display schema"
  it("edits the timeline's own controls in the Display panel", async () => {
    const { bar } = await setup();
    fireEvent.click(
      screen.getByRole("button", { name: t("views.toolbar.display") }),
    );
    expect(screen.queryByLabelText(t("views.display.group"))).toBeNull();
    const scale = await screen.findByLabelText(t("views.timeline.scale"));
    fireEvent.change(scale, { target: { value: "month" } });
    await waitFor(() =>
      expect(screen.getByTestId(`timeline-item-${bar.id}`).style.width).toBe(
        "60px",
      ),
    );
  });
});
