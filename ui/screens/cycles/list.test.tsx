// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { Activity, useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reactor, resetReactor } from "../../../tests/views/reactor-mock.js";
import { Toaster } from "../../components/ui/sonner.js";
import { TooltipProvider } from "../../components/ui/tooltip.js";
import { IndexApiProvider } from "../../lib/use-index-api.js";
import type { ProjectAction, ProjectDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { documentStore, project } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { addDays, utcDay } from "./model.js";
import { CyclesPage } from "./list.js";
import {
  FakeCyclesApi,
  type FakeCycleIssue,
} from "./testing/fake-cycles-api.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("../../../tests/views/reactor-mock.js")).mockReactorBrowser(
    orig,
  ),
);

const today = utcDay(new Date());
const AT = new Date().toISOString();

afterEach(() => {
  cleanup();
  resetReactor();
});

type Seed = {
  id: string;
  name: string;
  from: number;
  to: number;
  goal?: string;
};

function setup(
  seeds: Seed[],
  issues: FakeCycleIssue[],
  layout: "table" | "timeline" = "table",
) {
  const base = project({ key: "IY" });
  const store = documentStore<ProjectDocument, ProjectAction>(Project, base);
  const features = base.state.global.features;
  store.dispatch(
    Project.actions.setFeatures({
      features: { ...features, cycles: true },
      at: AT,
    }),
  );
  for (const seed of seeds)
    store.dispatch(
      Project.actions.addCycle({
        id: seed.id,
        name: seed.name,
        goal: seed.goal,
        startDate: addDays(today, seed.from),
        endDate: addDays(today, seed.to),
        at: AT,
      }),
    );
  store.dispatched.length = 0;
  const api = new FakeCyclesApi(
    () => ({
      projectId: store.document.header.id,
      cycles: store.document.state.global.cycles,
    }),
    issues,
  );
  const index = new FakeIndexApi();
  api.feed = index.push.bind(index);
  const original = reactor.write.execute;
  reactor.write.execute = async (id, branch, actions) => {
    for (const action of actions)
      if (action.type === "SET_CYCLE")
        for (const issue of api.issues)
          if (issue.id === id)
            issue.cycleId = (
              action.input as { cycleId: string | null }
            ).cycleId;
    return original.call(reactor.write, id, branch, actions);
  };
  const covers = new Set<(covered: boolean) => void>();
  function Page() {
    const [, bump] = useState(0);
    const [covered, setCovered] = useState(false);
    useEffect(() => void covers.add(setCovered), []);
    const [current, setLayout] = useState(layout);
    return (
      <TooltipProvider>
        <IndexApiProvider api={index}>
          <Activity mode={covered ? "hidden" : "visible"}>
            <CyclesPage
              project={store.document}
              workspaceSlug="acme"
              workspaceId="ws"
              role="member"
              dispatch={(action, onErrors, onSuccess) => {
                store.dispatch(action, onErrors, onSuccess);
                api.documentChanged();
                bump((n) => n + 1);
              }}
              api={api}
              layout={current}
              onLayout={setLayout}
              today={today}
            />
          </Activity>
        </IndexApiProvider>
        <Toaster />
      </TooltipProvider>
    );
  }
  renderInRouter(<Page />);
  return {
    store,
    api,
    /** Hides the page as the login page does when the session expires. */
    cover: (covered: boolean) =>
      act(() => covers.forEach((set) => set(covered))),
    restore: () => (reactor.write.execute = original),
  };
}

const issue = (
  id: string,
  cycleId: string | null,
  category: FakeCycleIssue["category"] = "UNSTARTED",
): FakeCycleIssue => ({ id, key: `IY-${id}`, cycleId, category });

async function openMenu(rowId: string, item: RegExp | string) {
  const row = await screen.findByTestId(`cycle-row-${rowId}`);
  await userEvent.click(
    within(row).getByRole("button", { name: t("cycles.menu") }),
  );
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}

describe("cycles list", { timeout: 30_000 }, () => {
  // AC 09-5
  it("finishes the active cycle, moves its row to Completed and opens Transfer", async () => {
    const { store } = setup(
      [{ id: "c1", name: "Sprint 1", from: -3, to: 10 }],
      [
        issue("a", "c1"),
        issue("b", "c1", "STARTED"),
        issue("c", "c1", "COMPLETED"),
      ],
    );
    await openMenu("c1", t("cycles.action.finish"));
    await userEvent.click(
      await screen.findByRole("button", { name: t("cycles.finish.confirm") }),
    );
    await waitFor(() =>
      expect(store.document.state.global.cycles[0]?.completedAt).toBeTruthy(),
    );
    expect(store.dispatched.map((a) => a.type)).toEqual(["FINISH_CYCLE"]);
    const completed = await screen.findByRole("region", {
      name: t("cycles.group.completed", { count: 1 }),
      hidden: true,
    });
    expect(within(completed).getByTestId("cycle-row-c1")).toBeTruthy();
    expect(
      await screen.findByText(t("cycles.transfer.title", { count: 2 })),
    ).toBeTruthy();
  });

  // AC 09-6
  it("starts the next cycle today and moves only the unfinished, unarchived issues", async () => {
    const { store, api } = setup(
      [
        { id: "c1", name: "Sprint 1", from: -3, to: 10 },
        { id: "c2", name: "Sprint 2", from: 11, to: 24 },
      ],
      [
        issue("a", "c1"),
        issue("b", "c1", "STARTED"),
        issue("c", "c1", "BACKLOG"),
        issue("done", "c1", "COMPLETED"),
        issue("canceled", "c1", "CANCELED"),
        { ...issue("archived", "c1"), archived: true },
      ],
    );
    await openMenu("c1", t("cycles.action.startNext"));
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("cycles.startNext.confirm"),
      }),
    );
    await waitFor(() =>
      expect(api.issues.filter((x) => x.cycleId === "c2")).toHaveLength(3),
    );
    const [first, next] = store.document.state.global.cycles;
    expect(store.dispatched.map((a) => a.type)).toEqual(["START_NEXT_CYCLE"]);
    expect(first?.completedAt).toBeTruthy();
    expect(next).toMatchObject({
      startDate: today,
      endDate: addDays(today, 24),
    });
    expect(
      api.issues
        .filter((x) => x.cycleId === "c2")
        .map((x) => x.id)
        .sort(),
    ).toEqual(["a", "b", "c"]);
    expect(
      api.issues
        .filter((x) => x.cycleId === "c1")
        .map((x) => x.id)
        .sort(),
    ).toEqual(["archived", "canceled", "done"]);
  });

  // AC 09-6
  it("lists the issues Start next couldn't move, and says so when it can't list them", async () => {
    const { restore } = setup(
      [
        { id: "c1", name: "Sprint 1", from: -3, to: 10 },
        { id: "c2", name: "Sprint 2", from: 11, to: 24 },
      ],
      [issue("a", "c1"), issue("b", "c1")],
    );
    const execute = reactor.write.execute;
    reactor.write.execute = async (id, branch, actions) => {
      if (id === "b") throw new Error("denied");
      return execute.call(reactor.write, id, branch, actions);
    };
    await openMenu("c1", t("cycles.action.startNext"));
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("cycles.startNext.confirm"),
      }),
    );
    expect(
      await screen.findByText(t("cycles.transfer.failed", { key: "IY-b" })),
    ).toBeTruthy();
    restore();
  });

  // AC 09-6
  it("says so when Start next can't list the issues to move", async () => {
    const { api } = setup(
      [
        { id: "c1", name: "Sprint 1", from: -3, to: 10 },
        { id: "c2", name: "Sprint 2", from: 11, to: 24 },
      ],
      [issue("a", "c1")],
    );
    api.unfinishedIssueIds = async () => {
      throw new Error("index down");
    };
    await openMenu("c1", t("cycles.action.startNext"));
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("cycles.startNext.confirm"),
      }),
    );
    expect(
      await screen.findByText(t("cycles.transfer.lookupFailed")),
    ).toBeTruthy();
  });

  // AC 09-7
  it("signs each SET_CYCLE as the user, and a rerun after an interruption moves only the rest", async () => {
    const ids = ["t1", "t2", "t3", "t4", "t5"];
    const { api, restore } = setup(
      [
        { id: "c1", name: "Sprint 1", from: -3, to: 10 },
        { id: "c2", name: "Sprint 2", from: 11, to: 24 },
      ],
      ids.map((id) => issue(id, "c1")),
    );
    const apply = reactor.write.execute;
    let calls = 0;
    reactor.write.execute = async (id, branch, actions) => {
      calls += 1;
      if (calls > 2) throw new Error("connection lost");
      return apply.call(reactor.write, id, branch, actions);
    };
    await openMenu("c1", t("cycles.action.transfer", { count: 5 }));
    await userEvent.click(
      await screen.findByRole("button", { name: t("cycles.transfer.confirm") }),
    );
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(3));
    expect(api.issues.filter((x) => x.cycleId === "c2")).toHaveLength(2);

    reactor.write.execute = apply;
    await userEvent.click(
      await screen.findByRole("button", { name: t("cycles.transfer.confirm") }),
    );
    await waitFor(() =>
      expect(api.issues.filter((x) => x.cycleId === "c2")).toHaveLength(5),
    );
    const writes = reactor.writes.filter(
      (w) => w.actions[0]?.type === "SET_CYCLE",
    );
    expect(writes).toHaveLength(5);
    for (const write of writes)
      expect(
        (reactor.operations.get(write.documentId) ?? []).every(
          (op) => op.action.context?.signer?.user?.address === reactor.user,
        ),
      ).toBe(true);
    restore();
  });

  it("keeps the chosen cycle when the login page covered the dialog", async () => {
    const { cover, restore } = setup(
      [
        { id: "c1", name: "Sprint 1", from: -3, to: 10 },
        { id: "c2", name: "Sprint 2", from: 11, to: 24 },
        { id: "c3", name: "Sprint 3", from: 25, to: 38 },
      ],
      [issue("t1", "c1")],
    );
    await openMenu("c1", t("cycles.action.transfer", { count: 1 }));
    const target = () =>
      screen.getByLabelText<HTMLSelectElement>(t("cycles.transfer.target"));
    await screen.findByLabelText(t("cycles.transfer.target"));
    expect(target().value).toBe("c2");
    await userEvent.selectOptions(target(), "c3");
    cover(true);
    cover(false);
    expect(target().value).toBe("c3");
    restore();
  });

  // AC 09-1
  it("fills the New cycle dialog from the last cycle and recomputes Ends with the length", async () => {
    const { store } = setup(
      [{ id: "c1", name: "Sprint 12", from: -3, to: 10 }],
      [],
    );
    await userEvent.click(
      await screen.findByRole("button", { name: t("cycles.new") }),
    );
    const name = await screen.findByLabelText<HTMLInputElement>(
      t("cycles.dialog.name"),
    );
    const start = screen.getByLabelText<HTMLInputElement>(
      t("cycles.dialog.starts"),
    );
    const length = screen.getByLabelText<HTMLInputElement>(
      t("cycles.dialog.length"),
    );
    const end = screen.getByLabelText<HTMLInputElement>(
      t("cycles.dialog.ends"),
    );
    expect(name.value).toBe("Sprint 13");
    expect(start.value).toBe(addDays(today, 11));
    expect(length.value).toBe("2");
    expect(end.value).toBe(addDays(today, 11 + 13));
    fireEvent.change(length, { target: { value: "3" } });
    expect(end.value).toBe(addDays(today, 11 + 20));
    fireEvent.change(end, { target: { value: addDays(today, 30) } });
    expect(length.value).toBe("custom");
    await userEvent.click(
      screen.getByRole("button", { name: t("cycles.dialog.create") }),
    );
    await waitFor(() =>
      expect(store.document.state.global.cycles).toHaveLength(2),
    );
    expect(store.document.state.global.cycles[1]).toMatchObject({
      name: "Sprint 13",
      startDate: addDays(today, 11),
      endDate: addDays(today, 30),
    });
  });

  it("says why a cycle overlapping another can't be created", async () => {
    setup([{ id: "c1", name: "Sprint 1", from: -3, to: 10 }], []);
    await userEvent.click(
      await screen.findByRole("button", { name: t("cycles.new") }),
    );
    fireEvent.change(await screen.findByLabelText(t("cycles.dialog.starts")), {
      target: { value: addDays(today, 5) },
    });
    await userEvent.click(
      screen.getByRole("button", { name: t("cycles.dialog.create") }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      t("cycles.error.CycleOverlap"),
    );
  });

  it("shows the goal on hover and a progress bar in the table", async () => {
    setup(
      [
        {
          id: "c1",
          name: "Sprint 1",
          from: -3,
          to: 10,
          goal: "Ship the board",
        },
      ],
      [issue("a", "c1", "COMPLETED"), issue("b", "c1")],
    );
    const row = await screen.findByTestId("cycle-row-c1");
    expect(
      within(row).getByTestId("cycle-progress-c1").getAttribute("style"),
    ).toContain("50%");
    await userEvent.hover(within(row).getByRole("link", { name: "Sprint 1" }));
    expect(
      (await screen.findAllByText("Ship the board")).length,
    ).toBeGreaterThan(0);
  });

  it("writes the range and completed / total inside a wide bar and captures the pointer on a drag", async () => {
    const capture = vi.spyOn(Element.prototype, "setPointerCapture");
    const { store } = setup(
      [{ id: "c2", name: "Sprint 2", from: 11, to: 24 }],
      [issue("a", "c2", "COMPLETED"), issue("b", "c2")],
      "timeline",
    );
    const bar = await screen.findByTestId("cycle-bar-c2");
    expect(bar.textContent).toContain("1 / 2");
    fireEvent.pointerDown(bar, { clientX: 100, pointerId: 1 });
    expect(capture).toHaveBeenCalledWith(1);
    fireEvent.pointerUp(bar);
    expect(store.dispatched).toHaveLength(0);
    capture.mockRestore();
  });

  it("drags an upcoming bar to move it and snaps back when it would overlap", async () => {
    const { store } = setup(
      [
        { id: "c1", name: "Sprint 1", from: -3, to: 10 },
        { id: "c2", name: "Sprint 2", from: 11, to: 24 },
      ],
      [],
      "timeline",
    );
    const bar = await screen.findByTestId("cycle-bar-c2");
    fireEvent.pointerDown(bar, { clientX: 100 });
    fireEvent.pointerMove(bar, { clientX: 100 + 12 * 3 });
    fireEvent.pointerUp(bar);
    await waitFor(() => expect(store.dispatched).toHaveLength(1));
    expect(store.dispatched[0]).toMatchObject({ type: "UPDATE_CYCLE" });
    expect(store.document.state.global.cycles[1]).toMatchObject({
      startDate: addDays(today, 14),
      endDate: addDays(today, 27),
    });
    const back = screen.getByTestId("cycle-bar-c2");
    fireEvent.pointerDown(back, { clientX: 400 });
    fireEvent.pointerMove(back, { clientX: 400 - 12 * 8 });
    fireEvent.pointerUp(back);
    expect(store.dispatched).toHaveLength(1);
    expect(store.document.state.global.cycles[1]?.startDate).toBe(
      addDays(today, 14),
    );
  });

  it("offers no drag on an active bar's start and none on completed bars", async () => {
    const { store } = setup(
      [
        { id: "old", name: "Old", from: -30, to: -17 },
        { id: "c1", name: "Sprint 1", from: -3, to: 10 },
      ],
      [],
      "timeline",
    );
    const active = await screen.findByTestId("cycle-bar-c1");
    fireEvent.pointerDown(active, { clientX: 100 });
    fireEvent.pointerMove(active, { clientX: 220 });
    fireEvent.pointerUp(active);
    const old = screen.getByTestId("cycle-bar-old");
    fireEvent.pointerDown(old, { clientX: 100 });
    fireEvent.pointerMove(old, { clientX: 220 });
    fireEvent.pointerUp(old);
    expect(store.dispatched).toHaveLength(0);
    const end = screen.getByTestId("cycle-edge-end-c1");
    fireEvent.pointerDown(end, { clientX: 500 });
    fireEvent.pointerMove(screen.getByTestId("cycle-bar-c1"), {
      clientX: 500 + 12 * 2,
    });
    fireEvent.pointerUp(screen.getByTestId("cycle-bar-c1"));
    await waitFor(() => expect(store.dispatched).toHaveLength(1));
    expect(store.document.state.global.cycles[1]?.endDate).toBe(
      addDays(today, 12),
    );
  });
});
