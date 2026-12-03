// @vitest-environment happy-dom
// 05 "Undo": the step is recorded when the edit is made, so ⌘Z right after
// it works while the write is still on its way; a write that fails drops it.
import { act, cleanup, renderHook } from "@testing-library/react";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TicketAction, TicketDocument } from "../../lib/workspace.js";
import { project, signed, ticket, workspace } from "../testing/documents.js";
import { useTicketEdit, type TicketScope } from "./scope.js";
import { undoStack } from "./undo.js";

beforeEach(() => undoStack.clear());
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";

/**
 * A scope whose writes land only when the test releases them, as a write to
 * the local reactor does a moment after the control commits.
 */
function slowScope(fail = false) {
  const tl = project({ key: "TL" });
  let document: TicketDocument = ticket({
    projectId: tl.header.id,
    number: 3,
    priority: "HIGH",
  });
  const written: TicketAction[][] = [];
  const queue: (() => void)[] = [];
  const scope = (): TicketScope =>
    ({
      ticket: document,
      dispatch: (
        actions: TicketAction | TicketAction[],
        onErrors?: (errors: Error[]) => void,
        onSuccess?: (d: unknown, outcome: { rejected: Error[] }) => void,
      ) => {
        const list = Array.isArray(actions) ? actions : [actions];
        queue.push(() => {
          if (fail) return onErrors?.([new Error("Denied")]);
          written.push(list);
          for (const action of list)
            document = Ticket.reducer(document, signed(action));
          onSuccess?.(document, { rejected: [] });
        });
      },
      project: tl,
      projects: [tl],
      tickets: [document],
      workspace: workspace(),
      slug: "acme",
      driveId: "drive",
      folders: new Map(),
      me: undefined,
      role: "owner",
      roleFor: () => "owner",
    }) as unknown as TicketScope;
  const release = () => {
    while (queue.length) queue.shift()!();
  };
  return { scope, written, release };
}

const lower = () => Ticket.actions.setPriority({ priority: "LOW", at: AT });

describe("an Undo made right after the edit", () => {
  it("is found before the write lands and undoes once it has", async () => {
    const { scope, written, release } = slowScope();
    const hook = renderHook(() => useTicketEdit(scope()));
    let edit!: Promise<void>;
    act(() => {
      edit = hook.result.current.edit(lower());
    });
    // The step is on the stack while the write is still pending.
    expect(hook.result.current.canUndo).toBe(true);
    expect(hook.result.current.undoBlocked).toBe(false);
    let undone!: Promise<boolean>;
    act(() => {
      undone = hook.result.current.undo();
    });
    await act(async () => {
      release();
      await edit;
      await Promise.resolve();
      release();
    });
    expect(await undone).toBe(true);
    expect(written.map((w) => w.map((a) => [a.type, a.input]))).toMatchObject([
      [["SET_PRIORITY", { priority: "LOW" }]],
      [["SET_PRIORITY", { priority: "HIGH" }]],
    ]);
  });

  it("is dropped with the step when the write fails", async () => {
    const { scope, written, release } = slowScope(true);
    const hook = renderHook(() => useTicketEdit(scope()));
    let edit!: Promise<void>;
    act(() => {
      edit = hook.result.current.edit(lower());
    });
    let undone!: Promise<boolean>;
    act(() => {
      undone = hook.result.current.undo();
    });
    await act(async () => {
      release();
      await edit.catch(() => undefined);
    });
    expect(await undone).toBe(false);
    expect(undoStack.top(scope().ticket.header.id)).toBeUndefined();
    expect(written).toEqual([]);
  });
});
