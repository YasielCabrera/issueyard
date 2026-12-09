// @vitest-environment happy-dom
// Undo by operation id (05 "Undo", 06 "Undo unit"): a gesture is undone only
// while its operations are the ticket's newest, whoever's values they show.
import { act, cleanup, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { Toaster } from "../../ui/components/ui/sonner.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { useTicketList } from "../../ui/screens/views/data/use-ticket-list.js";
import { planBulk, mergePlans } from "../../ui/screens/views/model/edits.js";
import { clearGestures } from "../../ui/screens/views/undo/undo-stack.js";
import { unitState } from "../../ui/screens/views/undo/undo-unit.js";
import { useViewEdits } from "../../ui/screens/views/undo/use-view-edits.js";
import { t } from "../../ui/strings/index.js";
import { TicketV1 } from "../../document-models/index.js";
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

  it("names whoever changed the ticket after the unit", () => {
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
    () => {
      const list = useTicketList(null);
      return useViewEdits({
        data: workspace,
        list,
        scope: { kind: "project", projectId: IY.id },
      });
    },
    { wrapper },
  );
  return { ticket, hook };
}

describe("undoing a gesture", () => {
  // AC 05-23
  it("restores the previous priority with a new SET_PRIORITY on ⌘Z, and inverts a two-operation gesture in reverse order", async () => {
    const { ticket, hook } = setup();
    await act(() =>
      hook.result.current.bulk([ticket], { kind: "priority", value: "LOW" }),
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
        [ticket],
        { kind: "addLabel", value: "iy-bug" },
        false,
        workspace,
      ),
      planBulk(
        [ticket],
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
  it("refuses Undo once another member changed the ticket, and says who", async () => {
    const { ticket, hook } = setup();
    await act(() =>
      hook.result.current.bulk([ticket], { kind: "priority", value: "LOW" }),
    );
    reactor.foreign(
      ticket.id,
      TicketV1.actions.setPriority({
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

  it("undoes the tickets of a bulk change that are still newest and reports the rest", async () => {
    const { ticket, hook } = setup();
    const other = row();
    reactor.seed(other);
    await act(() =>
      hook.result.current.bulk([ticket, other], {
        kind: "priority",
        value: "URGENT",
      }),
    );
    reactor.foreign(
      other.id,
      TicketV1.actions.setPriority({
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
    expect(reactor.writes.at(-1)!.documentId).toBe(ticket.id);
  });
});
