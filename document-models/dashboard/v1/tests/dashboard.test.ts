import { describe, expect, it } from "vitest";
import { AT, expectRejected, lastOperation } from "../../../shared/testing.js";
import { DashboardV1 } from "../../index.js";

const { actions, reducer, utils } = DashboardV1;

const widget = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  type: "ticket_count",
  title: null,
  x: 0,
  y: 0,
  w: 3,
  h: 3,
  config: '{"version":1}',
  ...overrides,
});

const initInput = {
  name: " Team ",
  icon: "chart-bar",
  scope: { kind: "PROJECT", projectId: "project-1" },
  position: 2,
  widgets: [widget("w1")],
  at: AT,
} as const;

const initialized = () =>
  reducer(utils.createDocument(), actions.initDashboard(initInput));

describe("INIT_DASHBOARD", () => {
  it("stores the trimmed name, scope and widgets at revision 0", () => {
    const document = initialized();
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global).toStrictEqual({
      name: "Team",
      icon: "chart-bar",
      scope: { kind: "PROJECT", projectId: "project-1" },
      position: 2,
      layoutRevision: 0,
      widgets: [widget("w1")],
    });
  });

  it("takes no widgets and no icon", () => {
    const document = reducer(
      utils.createDocument(),
      actions.initDashboard({
        name: "Empty",
        scope: { kind: "WORKSPACE" },
        position: 1,
        at: AT,
      }),
    );
    expect(document.state.global).toMatchObject({
      icon: null,
      scope: { kind: "WORKSPACE", projectId: null },
      widgets: [],
    });
  });

  it("refuses a second INIT_DASHBOARD", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.initDashboard({ ...initInput, name: "Other" }),
      "AlreadyInitialized",
    );
  });

  it.each([
    ["NameInvalid", { name: " " }],
    ["NameInvalid", { name: "x".repeat(61) }],
    ["IconInvalid", { icon: "Chart" }],
    ["IconInvalid", { icon: "x".repeat(41) }],
    ["InvalidWidgetGeometry", { widgets: [widget("a", { x: -1 })] }],
    ["InvalidWidgetGeometry", { widgets: [widget("a", { x: 10, w: 3 })] }],
    ["InvalidWidgetGeometry", { widgets: [widget("a", { w: 1 })] }],
    ["InvalidWidgetGeometry", { widgets: [widget("a", { h: 1 })] }],
    ["InvalidWidgetGeometry", { widgets: [widget("a"), widget("a")] }],
    [
      "TooManyWidgets",
      {
        widgets: Array.from({ length: 51 }, (_, index) => widget(`w${index}`)),
      },
    ],
    [
      "ConfigTooLarge",
      { widgets: [widget("a", { config: "x".repeat(16 * 1024 + 1) })] },
    ],
  ] as const)("rejects %s for %j", (error, override) => {
    expectRejected(
      reducer,
      utils.createDocument(),
      actions.initDashboard({ ...initInput, ...override }),
      error,
    );
  });

  it("accepts 50 widgets and a config of exactly 16 KB", () => {
    const widgets = Array.from({ length: 50 }, (_, index) =>
      widget(`w${index}`, { config: index ? "{}" : "x".repeat(16 * 1024) }),
    );
    const document = reducer(
      utils.createDocument(),
      actions.initDashboard({ ...initInput, widgets }),
    );
    expect(document.state.global.widgets).toHaveLength(50);
  });
});

describe("SET_DASHBOARD_DETAILS and SET_DASHBOARD_POSITION", () => {
  it("renames, sets and clears the icon, and leaves absent fields alone", () => {
    let document = reducer(
      initialized(),
      actions.setDashboardDetails({ name: " Renamed ", at: AT }),
    );
    expect(document.state.global).toMatchObject({
      name: "Renamed",
      icon: "chart-bar",
    });
    document = reducer(
      document,
      actions.setDashboardDetails({ icon: null, at: AT }),
    );
    expect(document.state.global).toMatchObject({
      name: "Renamed",
      icon: null,
    });
    document = reducer(
      document,
      actions.setDashboardDetails({ icon: "flag", at: AT }),
    );
    expect(document.state.global.icon).toBe("flag");
  });

  it.each([
    ["NameInvalid", { name: "" }],
    ["NameInvalid", { name: "x".repeat(61) }],
    ["IconInvalid", { icon: "Bad Icon" }],
  ] as const)("rejects %s for %j", (error, input) => {
    expectRejected(
      reducer,
      initialized(),
      actions.setDashboardDetails({ ...input, at: AT }),
      error,
    );
  });

  it("moves the dashboard to a new position", () => {
    const document = reducer(
      initialized(),
      actions.setDashboardPosition({ position: 0.5, at: AT }),
    );
    expect(document.state.global.position).toBe(0.5);
  });
});

describe("SET_LAYOUT", () => {
  it("replaces every widget and bumps the revision", () => {
    const document = reducer(
      initialized(),
      actions.setLayout({
        widgets: [widget("a", { title: "Open" }), widget("b", { x: 3 })],
        expectedRevision: 0,
        at: AT,
      }),
    );
    expect(document.state.global.layoutRevision).toBe(1);
    expect(document.state.global.widgets.map((w) => w.id)).toEqual(["a", "b"]);
    expect(document.state.global.widgets[0]?.title).toBe("Open");
  });

  // AC 11-19
  it("rejects a second save made at the old revision", () => {
    const first = reducer(
      initialized(),
      actions.setLayout({
        widgets: [widget("a")],
        expectedRevision: 0,
        at: AT,
      }),
    );
    expectRejected(
      reducer,
      first,
      actions.setLayout({
        widgets: [widget("b")],
        expectedRevision: 0,
        at: AT,
      }),
      "StaleRevision",
    );
    expect(first.state.global.widgets.map((w) => w.id)).toEqual(["a"]);
  });

  it.each([
    ["InvalidWidgetGeometry", [widget("a", { w: 13 })]],
    ["InvalidWidgetGeometry", [widget("a"), widget("a", { x: 3 })]],
    [
      "TooManyWidgets",
      Array.from({ length: 51 }, (_, index) => widget(`w${index}`)),
    ],
    ["ConfigTooLarge", [widget("a", { config: "é".repeat(8 * 1024 + 1) })]],
  ] as const)("rejects %s", (error, widgets) => {
    expectRejected(
      reducer,
      initialized(),
      actions.setLayout({
        widgets: widgets as never,
        expectedRevision: 0,
        at: AT,
      }),
      error,
    );
  });
});
