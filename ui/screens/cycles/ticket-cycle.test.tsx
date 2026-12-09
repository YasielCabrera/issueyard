// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ProjectDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { apply, project, ticket, workspace } from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type { WorkspaceData } from "../../lib/workspace.js";
import { CyclesApiProvider } from "./api.js";
import { FakeCyclesApi } from "./testing/fake-cycles-api.js";
import { TicketCycleHistory } from "./ticket-cycle.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const AT = "2026-12-01T10:00:00.000Z";

function withCycles(
  cyclesOn: boolean,
  cycles: [id: string, name: string, start: string, end: string][],
): ProjectDocument {
  const base = project({ key: "IY" });
  const features = base.state.global.features;
  return apply(Project, base, [
    Project.actions.setFeatures({
      features: { ...features, cycles: cyclesOn },
      at: AT,
    }),
    ...cycles.map(([id, name, startDate, endDate]) =>
      Project.actions.addCycle({ id, name, startDate, endDate, at: AT }),
    ),
  ]);
}

const CYCLES: Parameters<typeof withCycles>[1] = [
  ["old", "Sprint 0", "2026-11-16", "2026-11-29"],
  ["now", "Sprint 1", "2026-12-10", "2026-12-23"],
  ["next", "Sprint 2", "2026-12-24", "2027-01-06"],
];

describe("the ticket's Cycle property", { timeout: 30_000 }, () => {
  // AC 09-3
  it("lists a cycle that starts today under Active, by Connect's UTC date", async () => {
    // 00:30 UTC on Dec 10 is still Dec 9 in the Americas.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T00:30:00.000Z"));
    const iy = withCycles(true, CYCLES);
    renderTicket({
      ticket: ticket({ projectId: iy.header.id, number: 1 }),
      projects: [iy],
      workspace: workspace(),
    });
    await userEvent.click(
      await screen.findByRole("button", { name: t("cycles.property.label") }),
    );
    const list = await screen.findByRole("listbox");
    const group = (name: string) =>
      within(list).getByText(name).closest<HTMLElement>("[cmdk-group]")!;
    expect(
      within(group(t("cycles.state.ACTIVE"))).getByText("Sprint 1"),
    ).toBeTruthy();
    expect(
      within(group(t("cycles.state.UPCOMING"))).getByText("Sprint 2"),
    ).toBeTruthy();
    expect(within(list).queryByText("Sprint 0")).toBeNull();
  });

  it("sets and clears the ticket's cycle with SET_CYCLE", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
    const iy = withCycles(true, CYCLES);
    const harness = renderTicket({
      ticket: ticket({ projectId: iy.header.id, number: 1 }),
      projects: [iy],
      workspace: workspace(),
    });
    const open = async () =>
      userEvent.click(
        await screen.findByRole("button", { name: t("cycles.property.label") }),
      );
    await open();
    await userEvent.click(await screen.findByText("Sprint 2"));
    expect(harness.ticket().state.global.cycleId).toBe("next");
    await open();
    await userEvent.click(
      await screen.findByText(t("cycles.property.none"), { selector: "span" }),
    );
    expect(harness.ticket().state.global.cycleId).toBeNull();
    expect(harness.dispatched.map((d) => d.action.type)).toEqual([
      "SET_CYCLE",
      "SET_CYCLE",
    ]);
  });

  it("shows a completed cycle as the value without offering it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
    const iy = withCycles(true, CYCLES);
    const { Ticket } = await import("document-models/ticket");
    const doc = apply(Ticket, ticket({ projectId: iy.header.id, number: 1 }), [
      Ticket.actions.setCycle({ cycleId: "old", at: AT }),
    ]);
    renderTicket({ ticket: doc, projects: [iy], workspace: workspace() });
    const trigger = await screen.findByRole("button", {
      name: t("cycles.property.label"),
    });
    expect(trigger.textContent).toContain("Sprint 0");
    await userEvent.click(trigger);
    const list = await screen.findByRole("listbox");
    const old = within(list).getByText("Sprint 0").closest("[cmdk-item]");
    expect(old?.getAttribute("aria-disabled")).toBe("true");
  });

  // AC 09-8
  it("counts a cycleId that matches no cycle as No cycle", async () => {
    const iy = withCycles(true, CYCLES);
    const { Ticket } = await import("document-models/ticket");
    const doc = apply(Ticket, ticket({ projectId: iy.header.id, number: 1 }), [
      Ticket.actions.setCycle({ cycleId: "deleted-long-ago", at: AT }),
    ]);
    renderTicket({ ticket: doc, projects: [iy], workspace: workspace() });
    expect(
      (await screen.findByRole("button", { name: t("cycles.property.label") }))
        .textContent,
    ).toContain(t("cycles.property.none"));
  });

  // AC 09-15
  it("is hidden while the project's Cycles feature is off, and its value comes back when it is on", async () => {
    const { Ticket } = await import("document-models/ticket");
    const off = withCycles(false, CYCLES);
    const doc = apply(Ticket, ticket({ projectId: off.header.id, number: 1 }), [
      Ticket.actions.setCycle({ cycleId: "now", at: AT }),
    ]);
    renderTicket({ ticket: doc, projects: [off], workspace: workspace() });
    await screen.findByRole("heading", { level: 1 }).catch(() => undefined);
    expect(
      screen.queryByRole("button", { name: t("cycles.property.label") }),
    ).toBeNull();
    cleanup();

    const on = withCycles(true, CYCLES);
    const again = apply(
      Ticket,
      ticket({ projectId: on.header.id, number: 1 }),
      [Ticket.actions.setCycle({ cycleId: "now", at: AT })],
    );
    expect(again.state.global.cycleId).toBe("now");
    renderTicket({ ticket: again, projects: [on], workspace: workspace() });
    expect(
      (await screen.findByRole("button", { name: t("cycles.property.label") }))
        .textContent,
    ).toContain("Sprint 1");
  });

  // AC 09-15
  it("hides the carry-over history while the project's Cycles feature is off", async () => {
    const history = (cyclesOn: boolean) => {
      const iy = withCycles(cyclesOn, CYCLES);
      const api = new FakeCyclesApi(
        () => ({ projectId: iy.header.id, cycles: [] }),
        [],
      );
      api.history.set("t1", {
        stretches: [],
        cycleIds: ["old", "now"],
        carriedOver: 1,
      });
      const data = {
        workspace: workspace(),
        projects: [iy],
      } as unknown as WorkspaceData;
      return render(
        <WorkspaceProvider data={data}>
          <CyclesApiProvider value={api}>
            <TicketCycleHistory
              ticketId="t1"
              workspaceId="ws"
              projectId={iy.header.id}
            />
          </CyclesApiProvider>
        </WorkspaceProvider>,
      );
    };
    history(true);
    expect(
      await screen.findByText(/Sprint 0 → Sprint 1/, { exact: false }),
    ).toBeTruthy();
    cleanup();
    history(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/Sprint 0/)).toBeNull();
  });
});
