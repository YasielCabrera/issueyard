// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { readLocal, writeLocal } from "../../lib/local-store.js";
import { renderDashboards } from "../../../tests/harness/dashboards/harness.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { renderView, stubLayout } from "../../../tests/views/harness.js";
import { row } from "../../../tests/views/fixture.js";
import { resetReactor } from "../../../tests/views/reactor-mock.js";
import { t } from "../../strings/index.js";
import { openAsView } from "./open-as-view.js";

vi.mock("@powerhousedao/reactor-browser", async (original) =>
  (await import("../../../tests/views/reactor-mock.js")).mockReactorBrowser(
    original,
  ),
);

beforeAll(() => stubLayout());
beforeEach(() => resetReactor());
afterEach(cleanup);

const OVERLAY = "view-overlay:fixed:workspace-1:workspace:all";

describe("Open as view", () => {
  // AC 11-29
  it("opens the All tab on the widget's filters, lists the tickets they match, offers Save as new view and changes no view document", async () => {
    const user = userEvent.setup();
    const view = renderDashboards({ dashboardId: "overview" });
    const region = await screen.findByRole("region", {
      name: t("dashboards.overview.overdue"),
    });
    await user.click(
      within(region).getByRole("button", { name: t("dashboards.widget.menu") }),
    );
    await user.click(
      await screen.findByRole("menuitem", {
        name: t("dashboards.widget.openAsView"),
      }),
    );
    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe("/acme/all"),
    );
    const overlay = await readLocal<{
      filters: { conditions: { field: string }[] };
    }>(OVERLAY);
    expect(overlay!.filters.conditions.map((c) => c.field)).toEqual([
      "dueDate",
      "statusCategory",
    ]);
    const counted = view.api
      .callsOf("ticketCount")
      .map(
        (call) => (call.input as { query: { filters: unknown } }).query.filters,
      );
    expect(counted).toContainEqual(overlay!.filters);
    expect(view.written).toEqual([]);
    const written = view.written.length;
    cleanup();

    const index = new FakeIndexApi();
    index.rows = [
      row({ id: "late-1", title: "Overdue login", sortKey: "a1" }),
      row({ id: "late-2", title: "Overdue export", sortKey: "a2" }),
      row({ id: "fine", title: "Not due yet", sortKey: "a3" }),
    ];
    index.unmatched = new Set(["fine"]);
    renderView({
      index,
      scope: { kind: "workspace" },
      path: "/acme/all",
    });
    expect(
      await screen.findByText("Overdue login", {}, { timeout: 30_000 }),
    ).toBeTruthy();
    expect(screen.getByText("Overdue export")).toBeTruthy();
    expect(screen.queryByText("Not due yet")).toBeNull();
    expect(
      await screen.findByRole("button", { name: t("views.edit.saveAs") }),
    ).toBeTruthy();
    const asked = index.calls
      .filter((call) => call.method === "ticketGroups")
      .map(
        (call) =>
          (call.input as { query: { filters: unknown[] } }).query.filters,
      );
    expect(
      asked.some((filters) =>
        filters.some(
          (f) => JSON.stringify(f) === JSON.stringify(overlay!.filters),
        ),
      ),
    ).toBe(true);
    expect(written).toBe(0);
  }, 90_000);

  it("keeps the All tab's display and layout when it replaces the filters", async () => {
    await writeLocal(OVERLAY, {
      display: { groupBy: "PRIORITY" },
      layout: "LIST",
      filters: { version: 1, match: "all", conditions: [] },
    });
    const filters = {
      version: 1 as const,
      match: "all" as const,
      conditions: [
        { id: "c", field: "priority", op: "is", values: ["URGENT"] },
      ],
    };
    const go = vi.fn();
    await openAsView(
      {
        slug: "acme",
        workspaceId: "workspace-1",
        projectId: null,
        projectKey: null,
      },
      filters as never,
      go,
    );
    expect(await readLocal(OVERLAY)).toEqual({
      display: { groupBy: "PRIORITY" },
      layout: "LIST",
      filters,
    });
    expect(go).toHaveBeenCalledWith("/acme/all");
  });
});
