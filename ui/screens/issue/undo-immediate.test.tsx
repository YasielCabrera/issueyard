// @vitest-environment happy-dom
// 05 "Undo": the step is recorded when the edit is made, so ⌘Z right after
// it works while the write is still on its way; a write that fails drops it.
import { act, cleanup, renderHook } from "@testing-library/react";
import { Issue } from "document-models/issue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IssueAction, IssueDocument } from "../../lib/workspace.js";
import { project, signed, issue, workspace } from "../testing/documents.js";
import { useIssueEdit, type IssueScope } from "./scope.js";
import { undoStack } from "./undo.js";

const cache = vi.hoisted(() => ({ get: vi.fn<() => Promise<unknown>>() }));
vi.mock("@powerhousedao/reactor-browser", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useDocumentCache: () => cache,
}));

beforeEach(() => undoStack.clear());
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";

/**
 * A scope whose writes land only when the test releases them, as a write to
 * the local reactor does a moment after the control commits.
 */
function slowScope(fail = false) {
  const iy = project({ key: "IY" });
  let document: IssueDocument = issue({
    projectId: iy.header.id,
    number: 3,
    priority: "HIGH",
  });
  const written: IssueAction[][] = [];
  const queue: (() => void)[] = [];
  const scope = (): IssueScope =>
    ({
      issue: document,
      dispatch: (
        actions: IssueAction | IssueAction[],
        onErrors?: (errors: Error[]) => void,
        onSuccess?: (d: unknown, outcome: { rejected: Error[] }) => void,
      ) => {
        const list = Array.isArray(actions) ? actions : [actions];
        queue.push(() => {
          if (fail) return onErrors?.([new Error("Denied")]);
          written.push(list);
          for (const action of list)
            document = Issue.reducer(document, signed(action));
          onSuccess?.(document, { rejected: [] });
        });
      },
      project: iy,
      projects: [iy],
      issues: [document],
      workspace: workspace(),
      slug: "acme",
      driveId: "drive",
      folders: new Map(),
      me: undefined,
      role: "owner",
      roleFor: () => "owner",
    }) as unknown as IssueScope;
  const release = () => {
    while (queue.length) queue.shift()!();
  };
  return { scope, written, release };
}

const lower = () => Issue.actions.setPriority({ priority: "LOW", at: AT });

describe("an Undo made right after the edit", () => {
  it("is found before the write lands and undoes once it has", async () => {
    const { scope, written, release } = slowScope();
    const hook = renderHook(() => useIssueEdit(scope()));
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
    const hook = renderHook(() => useIssueEdit(scope()));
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
    expect(undoStack.top(scope().issue.header.id)).toBeUndefined();
    expect(written).toEqual([]);
  });
});

describe("a write acknowledged ahead of the visible issue", () => {
  afterEach(() => {
    vi.useRealTimers();
    cache.get.mockReset();
  });

  it.each(["missed", "received", "closed"])(
    "refreshes the cached revision only when the update was %s",
    async (mode) => {
      vi.useFakeTimers();
      const { scope, release, written } = slowScope();
      const before = scope();
      cache.get.mockImplementation(() => Promise.resolve(scope().issue));
      const hook = renderHook((s: IssueScope) => useIssueEdit(s), {
        initialProps: before,
      });
      await act(async () => {
        const edit = hook.result.current.edit(lower());
        release();
        await edit;
      });
      if (mode === "received") hook.rerender(scope());
      if (mode === "closed") hook.unmount();
      await vi.advanceTimersByTimeAsync(4000);
      expect(cache.get).toHaveBeenCalledTimes(mode === "missed" ? 1 : 0);
      if (mode === "missed")
        expect(cache.get).toHaveBeenCalledWith(before.issue.header.id, true);
      expect(written).toHaveLength(1);
    },
  );
});
