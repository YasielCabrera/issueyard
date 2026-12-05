import {
  dragEdge,
  dropOnDay,
  dropOnUnscheduled,
  moveBar,
  paintDates,
} from "../../ui/screens/views/model/dates-drag.js";

const both = { startDate: "2026-12-07", dueDate: "2026-12-11" };

describe("dragging dates", () => {
  // AC 06-23
  it("shifts both dates of a bar by whole days", () => {
    expect(moveBar(both, 3)).toEqual({
      startDate: "2026-12-10",
      dueDate: "2026-12-14",
    });
    expect(moveBar(both, -8)).toEqual({
      startDate: "2026-11-29",
      dueDate: "2026-12-03",
    });
    expect(moveBar(both, 0)).toBeNull();
  });

  // AC 06-23
  it("moves the one date of a diamond", () => {
    expect(moveBar({ startDate: null, dueDate: "2026-12-31" }, 2)).toEqual({
      startDate: null,
      dueDate: "2027-01-02",
    });
  });

  // AC 06-23
  it("changes only the dragged edge, and an edge can't cross the other", () => {
    expect(dragEdge(both, "dueDate", 4)).toEqual({
      startDate: "2026-12-07",
      dueDate: "2026-12-15",
    });
    expect(dragEdge(both, "startDate", -2)).toEqual({
      startDate: "2026-12-05",
      dueDate: "2026-12-11",
    });
    expect(dragEdge(both, "startDate", 5)).toBeNull();
    expect(dragEdge(both, "dueDate", -5)).toBeNull();
    expect(dragEdge(both, "dueDate", -4)).toEqual({
      startDate: "2026-12-07",
      dueDate: "2026-12-07",
    });
  });

  // AC 06-23
  it("paints both dates across an empty track, in order", () => {
    expect(paintDates("2026-12-09", "2026-12-03")).toEqual({
      startDate: "2026-12-03",
      dueDate: "2026-12-09",
    });
  });

  // AC 06-24
  it("keeps the duration when a calendar drop moves a ticket by its due date", () => {
    expect(dropOnDay(both, "dueDate", "2026-12-20")).toEqual({
      startDate: "2026-12-16",
      dueDate: "2026-12-20",
    });
    expect(dropOnDay(both, "startDate", "2026-12-01")).toEqual({
      startDate: "2026-12-01",
      dueDate: "2026-12-05",
    });
    expect(dropOnDay(both, "dueDate", "2026-12-11")).toBeNull();
  });

  // AC 06-24
  it("sets the date of an unscheduled ticket and clears only dateField on Unscheduled", () => {
    expect(
      dropOnDay(
        { startDate: "2026-12-07", dueDate: null },
        "dueDate",
        "2026-12-12",
      ),
    ).toEqual({ startDate: "2026-12-07", dueDate: "2026-12-12" });
    expect(dropOnUnscheduled(both, "dueDate")).toEqual({
      startDate: "2026-12-07",
      dueDate: null,
    });
    expect(
      dropOnUnscheduled({ startDate: "2026-12-07", dueDate: null }, "dueDate"),
    ).toBeNull();
  });
});
