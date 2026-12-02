import {
  defaultDisplay,
  readDisplay,
} from "../../ui/screens/views/model/display.js";
import {
  changeOverlay,
  effectiveView,
  fixedBase,
} from "../../ui/screens/views/model/view-state.js";

describe("the display schema", () => {
  // AC 06-11
  it("fills missing keys with the defaults and turns a subGroup equal to group into none", () => {
    const display = readDisplay(
      {
        board: {
          group: "priority",
          subGroup: "priority",
          properties: ["key", "nope"],
        },
        table: { ordering: { field: "bogus" } },
        weekStart: 3,
      },
      defaultDisplay(1),
    );
    const defaults = defaultDisplay(1);
    expect(display.board.group).toBe("priority");
    expect(display.board.subGroup).toBe("none");
    expect(display.board.properties).toEqual(["key"]);
    expect(display.board.showEmptyGroups).toBe(true);
    expect(display.table).toEqual(defaults.table);
    expect(display.weekStart).toBe(1);
    expect(readDisplay("not an object", defaults)).toEqual(defaults);
  });

  it("never lets the board drop its grouping", () => {
    expect(readDisplay({ board: { group: "none" } }).board.group).toBe(
      "status",
    );
  });

  // AC 06-4
  it("keeps each layout's grouping and properties when switching board to table and back", () => {
    const base = fixedBase("board");
    let overlay = changeOverlay(base, undefined, {
      display: {
        ...base.display,
        board: {
          ...base.display.board,
          group: "priority",
          properties: ["key"],
        },
      },
    });
    overlay = changeOverlay(base, overlay, { layout: "table" });
    const table = effectiveView(base, overlay);
    overlay = changeOverlay(base, overlay, {
      display: {
        ...table.display,
        table: {
          ...table.display.table,
          group: "assignee",
          properties: ["labels"],
        },
      },
    });
    overlay = changeOverlay(base, overlay, { layout: "board" });
    const back = effectiveView(base, overlay);
    expect(back.layout).toBe("board");
    expect(back.display.board.group).toBe("priority");
    expect(back.display.board.properties).toEqual(["key"]);
    expect(back.display.table.group).toBe("assignee");
    expect(back.display.table.properties).toEqual(["labels"]);
  });
});
