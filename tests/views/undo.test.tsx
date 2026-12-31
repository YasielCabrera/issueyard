// @vitest-environment happy-dom
// Undo by operation id (05 "Undo", 06 "Undo unit"): a gesture is undone only
// while its operations are the issue's newest, whoever's values they show.
import { act, cleanup, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { Toaster } from "../../ui/components/ui/sonner.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { useIssueList } from "../../ui/screens/views/data/use-issue-list.js";
import { planBulk, mergePlans } from "../../ui/screens/views/model/edits.js";
import { clearGestures } from "../../ui/screens/views/undo/undo-stack.js";
import { unitState } from "../../ui/screens/views/undo/undo-unit.js";
import { useViewEdits } from "../../ui/screens/views/undo/use-view-edits.js";
import { t } from "../../ui/strings/index.js";
import { IssueV2 } from "../../document-models/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { BOB, IY, row, workspace } from "./fixture.js";
import { reactor, resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

afterEach(() => {
  cleanup();
  resetReactor();
  clearGestures();
});

const op = (index: number, id: string, address = "me") => ({
  index,
  action: { id, context: { signer: { user: { address } } } },
});

describe("whether a unit is still the newest", () => {
  it("is newest when its operations are the last contiguous run", () => {
    const ops = [op(0, "x"), op(1, "a"), op(2, "b")];
    expect(unitState(ops, ["a", "b"])).toEqual({ kind: "newest" });
  });

  it("names whoever changed the issue after the unit", () => {
    const ops = [op(0, "a"), op(1, "z", BOB)];
    expect(unitState(ops, ["a"])).toEqual({ kind: "changed", by: BOB });
  });

  it("is missing when an operation isn't in the document or failed", () => {
    expect(unitState([op(0, "a")], ["a", "b"])).toEqual({ kind: "missing" });
    expect(
      unitState([{ ...op(0, "a"), error: "StaleRevision" }], ["a"]),
    ).toEqual({ kind: "missing" });
  });
});

function setup() {
  const index = new FakeIndexApi();
  const issue = row({ priority: "HIGH" });
  index.rows = [issue];
  reactor.seed(issue);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <IndexApiProvider api={index}>
      {children}
      <Toaster />
    </IndexApiProvider>
  );
  const hook = renderHook(
    () => {
      const list = useIssueList(null);
      return useViewEdits({
        data: workspace,
        list,
        scope: { kind: "project", projectId: IY.id },
      });
    },
    { wrapper },
  );
  return { issue, hook };
}

describe("undoing a gesture", () => {
  // AC 05-23
  it("restores the previous priority with a new SET_PRIORITY on ⌘Z, and inverts a two-operation gesture in reverse order", async () => {
    const { issue, hook } = setup();
    await act(() =>
      hook.result.current.bulk([issue], { kind: "priority", value: "LOW" }),
    );
    await act(async () => hook.result.current.undoLast());
    await vi.waitFor(() => expect(reactor.writes).toHaveLength(2));
    const undone = reactor.writes[1].actions[0];
    expect([undone.type, undone.input]).toMatchObject([
      "SET_PRIORITY",
      { priority: "HIGH" },
    ]);

    const two = mergePlans([
      planBulk(
        [issue],
        { kind: "addLabel", value: "iy-bug" },
        false,
        workspace,
      ),
      planBulk(
        [issue],
        { kind: "priority", value: "URGENT" },
        false,
        workspace,
      ),
    ]);
    await act(() => hook.result.current.apply(two));
    await act(async () => hook.result.current.undoLast());
    await vi.waitFor(() => expect(reactor.writes).toHaveLength(4));
    expect(reactor.writes[3].actions.map((a) => a.type)).toEqual([
      "SET_PRIORITY",
      "REMOVE_LABEL",
    ]);
  });

  // AC 05-23
  // AC 06-36
  it("refuses Undo once another member changed the issue, and says who", async () => {
    const { issue, hook } = setup();
    await act(() =>
      hook.result.current.bulk([issue], { kind: "priority", value: "LOW" }),
    );
    reactor.foreign(
      issue.id,
      IssueV2.actions.setPriority({
        priority: "LOW",
        at: new Date().toISOString(),
      }),
      BOB,
    );
    await act(async () => hook.result.current.undoLast());
    expect(
      await screen.findByText(t("views.undo.changedBy", { name: "Bob" })),
    ).toBeTruthy();
    expect(reactor.writes).toHaveLength(1);
  });

  it("undoes the issues of a bulk change that are still newest and reports the rest", async () => {
    const { issue, hook } = setup();
    const other = row();
    reactor.seed(other);
    await act(() =>
      hook.result.current.bulk([issue, other], {
        kind: "priority",
        value: "URGENT",
      }),
    );
    reactor.foreign(
      other.id,
      IssueV2.actions.setPriority({
        priority: "LOW",
        at: new Date().toISOString(),
      }),
      BOB,
    );
    await act(async () => hook.result.current.undoLast());
    expect(
      await screen.findByText(
        t("views.undo.bulk", { done: 1, total: 2, rest: 1 }),
      ),
    ).toBeTruthy();
    expect(reactor.writes.at(-1)!.documentId).toBe(issue.id);
  });
});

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
    const { issue, hook } = setup();
    const release = holdWrites();
    let change!: Promise<void>;
    act(() => {
      change = hook.result.current.bulk([issue], {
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
    const { issue, hook } = setup();
    reactor.failWith = "offline";
    await act(() =>
      hook.result.current.bulk([issue], { kind: "priority", value: "LOW" }),
    );
    act(() => hook.result.current.undoLast());
    expect(await screen.findByText(t("views.undo.nothing"))).toBeTruthy();
    expect(reactor.writes).toHaveLength(0);
  });
});
