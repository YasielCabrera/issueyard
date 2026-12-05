// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/tooltip.js";
import { DashboardsApiProvider } from "./api.js";
import {
  StatusHistorySection,
  formatDuration,
  statusMetrics,
} from "./status-history.js";
import { FakeDashboardsApi } from "./testing/fake-dashboards-api.js";
import { t } from "../../strings/index.js";

vi.mock("@powerhousedao/reactor-browser", async (original) =>
  (await import("../../../tests/views/reactor-mock.js")).mockReactorBrowser(
    original,
  ),
);

afterEach(cleanup);

const stretch = (
  statusId: string,
  category: string,
  enteredAt: string,
  leftAt: string | null,
) => ({ statusId, category, enteredAt, leftAt });

function renderSection(api: FakeDashboardsApi) {
  return render(
    <TooltipProvider>
      <DashboardsApiProvider api={api}>
        <StatusHistorySection ticketId="t1" workspaceId="w1" />
      </DashboardsApiProvider>
    </TooltipProvider>,
  );
}

describe("Status history", () => {
  // AC 11-23
  it("shows lead and cycle time for a ticket that went Todo, In Progress, Done", async () => {
    const api = new FakeDashboardsApi();
    api.history = [
      stretch(
        "todo",
        "UNSTARTED",
        "2026-12-01T00:00:00.000Z",
        "2026-12-02T00:00:00.000Z",
      ),
      stretch(
        "progress",
        "STARTED",
        "2026-12-02T00:00:00.000Z",
        "2026-12-04T12:00:00.000Z",
      ),
      stretch("done", "COMPLETED", "2026-12-04T12:00:00.000Z", null),
    ];
    renderSection(api);
    const section = await screen.findByRole("region", {
      name: t("dashboards.history.title"),
    });
    expect(section.textContent).toContain(
      `${t("dashboards.history.lead")}: 3d 12h`,
    );
    expect(section.textContent).toContain(
      `${t("dashboards.history.cycle")}: 2d 12h`,
    );
    expect(screen.getByTestId("status-bar").children).toHaveLength(3);
  });

  // AC 11-23
  it("shows no section for a ticket that has only been in Backlog", async () => {
    const api = new FakeDashboardsApi();
    api.history = [
      stretch("backlog", "BACKLOG", "2026-12-01T00:00:00.000Z", null),
    ];
    renderSection(api);
    await waitFor(() => expect(api.callsOf("statusHistory")).toHaveLength(1));
    expect(
      screen.queryByRole("region", { name: t("dashboards.history.title") }),
    ).toBeNull();
  });

  it("switches to one lane per status", async () => {
    const api = new FakeDashboardsApi();
    api.history = [
      stretch(
        "todo",
        "UNSTARTED",
        "2026-12-01T00:00:00.000Z",
        "2026-12-02T00:00:00.000Z",
      ),
      stretch("progress", "STARTED", "2026-12-02T00:00:00.000Z", null),
    ];
    renderSection(api);
    const toggle = await screen.findByRole("button", {
      name: t("dashboards.history.switch"),
    });
    toggle.click();
    expect(await screen.findByTestId("status-lanes")).toBeTruthy();
  });
});

describe("statusMetrics", () => {
  it("sums time per status, counts stretches and leaves lead figures empty until completed", () => {
    const metrics = statusMetrics(
      [
        stretch(
          "a",
          "STARTED",
          "2026-12-01T00:00:00.000Z",
          "2026-12-01T01:00:00.000Z",
        ),
        stretch(
          "b",
          "UNSTARTED",
          "2026-12-01T01:00:00.000Z",
          "2026-12-01T02:00:00.000Z",
        ),
        stretch("a", "STARTED", "2026-12-01T02:00:00.000Z", null),
      ],
      "2026-12-01T00:00:00.000Z",
      Date.parse("2026-12-01T05:00:00.000Z"),
    );
    expect(metrics.perStatus.get("a")).toEqual({
      ms: 4 * 3_600_000,
      stretches: 2,
    });
    expect(metrics.leadMs).toBeNull();
    expect(metrics.cycleMs).toBeNull();
  });

  it("counts a negative stretch as 0 and a ticket completed without starting has no cycle time", () => {
    const metrics = statusMetrics(
      [
        stretch(
          "a",
          "UNSTARTED",
          "2026-12-02T00:00:00.000Z",
          "2026-12-01T00:00:00.000Z",
        ),
        stretch("d", "COMPLETED", "2026-12-03T00:00:00.000Z", null),
      ],
      "2026-12-01T00:00:00.000Z",
      Date.parse("2026-12-03T00:00:00.000Z"),
    );
    expect(metrics.perStatus.get("a")!.ms).toBe(0);
    expect(metrics.leadMs).toBe(2 * 86_400_000);
    expect(metrics.cycleMs).toBeNull();
  });

  it("formats durations with their two largest units", () => {
    expect(formatDuration(30_000)).toBe("30s");
    expect(formatDuration(3_660_000)).toBe("1h 1m");
    expect(formatDuration(90_000_000)).toBe("1d 1h");
  });
});
