// @vitest-environment happy-dom
// The calendar layout (06 "Calendar"): a drop sets `dateField`, keeps a
// start-to-due duration, and a drop on Unscheduled clears only `dateField`.
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { formatDate, t } from "../../ui/strings/index.js";
import { addDays } from "../../packages/planning/src/index.js";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
import { viewerClock } from "../../ui/screens/views/model/query.js";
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

const today = viewerClock().today;
const fixed = [
  {
    id: "all",
    label: "All",
    fixedFilters: [],
    base: { ...fixedBase("board"), layout: "calendar" as const },
  },
];

async function setup() {
  const index = new FakeIndexApi();
  const span = row({
    title: "Spans four days",
    startDate: addDays(today, -4),
    dueDate: today,
  });
  const later = row({ title: "Unscheduled one" });
  index.rows = [span, later];
  for (const r of [span, later]) reactor.seed(r);
  const { router } = renderView({ index, fixed });
  await screen.findByTestId("calendar");
  return { span, later, index, router };
}

const drop = (target: HTMLElement) => fireEvent.drop(target);

describe("calendar", () => {
  // AC 06-24
  it("keeps the duration when a ticket with both dates moves by its due date", async () => {
    const { span } = await setup();
    const card = await screen.findByTestId(`calendar-ticket-${span.id}`);
    fireEvent.dragStart(card);
    drop(screen.getByTestId(`calendar-day-${addDays(today, 1)}`));
    await waitFor(() => expect(reactor.writes).toHaveLength(1));
    expect(reactor.writes[0].actions.map((a) => [a.type, a.input])).toEqual([
      [
        "SET_DATES",
        expect.objectContaining({
          startDate: addDays(today, -3),
          dueDate: addDays(today, 1),
        }),
      ],
    ]);
  });

  // AC 06-24
  it("clears only dateField when a ticket drops on Unscheduled", async () => {
    const { span } = await setup();
    const card = await screen.findByTestId(`calendar-ticket-${span.id}`);
    fireEvent.dragStart(card);
    drop(screen.getByTestId("calendar-unscheduled"));
    await waitFor(() => expect(reactor.writes).toHaveLength(1));
    expect(reactor.writes[0].actions.map((a) => [a.type, a.input])).toEqual([
      [
        "SET_DATES",
        expect.objectContaining({
          startDate: addDays(today, -4),
          dueDate: null,
        }),
      ],
    ]);
    await waitFor(() =>
      expect(
        within(screen.getByTestId("calendar-unscheduled")).getByTestId(
          `calendar-ticket-${span.id}`,
        ),
      ).toBeTruthy(),
    );
  });

  // AC 06-24
  it("sets the date of an unscheduled ticket dropped on a day", async () => {
    const { later } = await setup();
    const card = await screen.findByTestId(`calendar-ticket-${later.id}`);
    fireEvent.dragStart(card);
    drop(screen.getByTestId(`calendar-day-${today}`));
    await waitFor(() => expect(reactor.writes).toHaveLength(1));
    expect(reactor.writes[0].actions.map((a) => [a.type, a.input])).toEqual([
      [
        "SET_DATES",
        expect.objectContaining({ startDate: null, dueDate: today }),
      ],
    ]);
  });

  // AC 06-24
  it("asks for the visible days and, apart, for the tickets without the date", async () => {
    const { index } = await setup();
    const queries = index.calls
      .filter((c) => c.method === "listTickets")
      .map((c) => (c.input as { query: Record<string, unknown> }).query);
    expect(
      queries.some(
        (q) => (q.dateWindow as { field: string } | null)?.field === "DUE",
      ),
    ).toBe(true);
    expect(
      queries.some((q) => JSON.stringify(q.filters).includes("is_not_set")),
    ).toBe(true);
  });

  // AC 06-24
  it("shows other members' changes and moves a card to Unscheduled when its date is cleared", async () => {
    const { span, index } = await setup();
    await screen.findByTestId(`calendar-ticket-${span.id}`);
    index.rows = index.rows.map((r) =>
      r.id === span.id ? { ...r, dueDate: null, headOperationIndex: 4 } : r,
    );
    act(() =>
      index.push({
        cursor: "1",
        reset: false,
        changes: [{ kind: "TICKET", id: span.id, projectId: span.projectId }],
      }),
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId("calendar-unscheduled")).getByTestId(
          `calendar-ticket-${span.id}`,
        ),
      ).toBeTruthy(),
    );
  });

  // 06 "Calendar"
  it("steps the month grid by calendar months, from the 31st too", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-31T12:00:00Z"));
    try {
      await setup();
      const days = () =>
        screen
          .getAllByTestId(/^calendar-day-/)
          .map((d) => d.dataset.testid!.slice("calendar-day-".length));
      expect(days()).toContain("2026-01-31");
      fireEvent.click(
        screen.getByRole("button", { name: t("views.calendar.next") }),
      );
      await waitFor(() => expect(days()).toContain("2026-02-28"));
      expect(days()).toContain("2026-02-01");
      expect(days()).not.toContain("2026-03-15");
      fireEvent.click(
        screen.getByRole("button", { name: t("views.calendar.next") }),
      );
      await waitFor(() => expect(days()).toContain("2026-03-15"));
    } finally {
      vi.useRealTimers();
    }
  });

  // 06 "Calendar"
  it("collapses the Unscheduled panel by writing showUnscheduled, which the Display panel shows", async () => {
    await setup();
    fireEvent.click(
      screen.getByRole("button", { name: t("views.calendar.hideUnscheduled") }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("calendar-unscheduled")).toBeNull(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: t("views.toolbar.display") }),
    );
    const toggle = await screen.findByRole("switch", {
      name: t("views.calendar.showUnscheduledToggle"),
    });
    expect((toggle as HTMLInputElement).checked).toBe(false);
  });

  // 06 "Calendar"
  it("opens New ticket with the day in dateField from a day's +", async () => {
    const { router } = await setup();
    fireEvent.click(
      screen.getByRole("button", {
        name: t("views.calendar.add", { date: formatDate(today) }),
      }),
    );
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        newTicket: "1",
        group: `dueDate:${today}`,
      }),
    );
  });

  // 06 "Display schema"
  it("edits the calendar's own controls in the Display panel", async () => {
    await setup();
    fireEvent.click(
      screen.getByRole("button", { name: t("views.toolbar.display") }),
    );
    expect(screen.queryByLabelText(t("views.display.group"))).toBeNull();
    fireEvent.change(await screen.findByLabelText(t("views.calendar.mode")), {
      target: { value: "byWeek" },
    });
    await waitFor(() =>
      expect(screen.getAllByTestId(/^calendar-day-/)).toHaveLength(14),
    );
    fireEvent.change(screen.getByLabelText(t("views.calendar.weeks")), {
      target: { value: "3" },
    });
    await waitFor(() =>
      expect(screen.getAllByTestId(/^calendar-day-/)).toHaveLength(21),
    );
  });
});
