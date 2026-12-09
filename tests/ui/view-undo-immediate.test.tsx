// @vitest-environment happy-dom
// 05 "Undo" from a view: ⌘Z right after a change finds its step while the
// writes are still on their way, and undoes it once they land.
import { act, cleanup, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { Toaster } from "../../ui/components/ui/sonner.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { useTicketList } from "../../ui/screens/views/data/use-ticket-list.js";
import { clearGestures } from "../../ui/screens/views/undo/undo-stack.js";
import { useViewEdits } from "../../ui/screens/views/undo/use-view-edits.js";
import { t } from "../../ui/strings/index.js";
import { IY, row, workspace } from "../views/fixture.js";
import { reactor, resetReactor } from "../views/reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("../views/reactor-mock.js")).mockReactorBrowser(orig),
);

afterEach(() => {
  cleanup();
  resetReactor();
  clearGestures();
});

function setup() {
  const index = new FakeIndexApi();
  const ticket = row({ priority: "HIGH" });
  index.rows = [ticket];
  reactor.seed(ticket);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <IndexApiProvider api={index}>
      {children}
      <Toaster />
    </IndexApiProvider>
  );
  const hook = renderHook(
    () =>
      useViewEdits({
        data: workspace,
        list: useTicketList(null),
        scope: { kind: "project", projectId: IY.id },
      }),
    { wrapper },
  );
  return { ticket, hook };
}

/** Holds the reactor's writes until `release`, as a slow local write would. */
function holdWrites() {
  const execute = reactor.write.execute;
  const held: (() => void)[] = [];
  reactor.write.execute = (...args) =>
    new Promise((resolve, reject) =>
      held.push(() => execute(...args).then(resolve, reject)),
    );
  return () => {
    reactor.write.execute = execute;
    for (const go of held.splice(0)) go();
  };
}

describe("⌘Z right after a change in a view", () => {
  it("undoes the change once its write lands", async () => {
    const { ticket, hook } = setup();
    const release = holdWrites();
    let change!: Promise<void>;
    act(() => {
      change = hook.result.current.bulk([ticket], {
        kind: "priority",
        value: "LOW",
      });
    });
    act(() => hook.result.current.undoLast());
    expect(screen.queryByText(t("views.undo.nothing"))).toBeNull();
    await act(async () => {
      release();
      await change;
    });
    await vi.waitFor(() => expect(reactor.writes).toHaveLength(2));
    expect([
      reactor.writes[1].actions[0].type,
      reactor.writes[1].actions[0].input,
    ]).toMatchObject(["SET_PRIORITY", { priority: "HIGH" }]);
  });

  it("says there is nothing to undo when the write failed", async () => {
    const { ticket, hook } = setup();
    reactor.failWith = "offline";
    await act(() =>
      hook.result.current.bulk([ticket], { kind: "priority", value: "LOW" }),
    );
    act(() => hook.result.current.undoLast());
    expect(await screen.findByText(t("views.undo.nothing"))).toBeTruthy();
    expect(reactor.writes).toHaveLength(0);
  });
});
