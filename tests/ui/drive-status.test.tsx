// @vitest-environment happy-dom
// The installed editor's header says when an edit has not synced, and never
// for one that is only on its way.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DriveStatus } from "../../ui/embedded/drive-status.js";
import { DriveContext, type DriveSession } from "../../ui/lib/drive-context.js";
import type { Pending } from "../../ui/lib/owner-receipts.js";

const NOW = Date.parse("2026-12-28T10:00:00.000Z");
const edit = (over: Partial<Pending> = {}): Pending => ({
  documentId: "issue",
  actionId: "a",
  label: "ADD_COMMENT",
  at: new Date(NOW).toISOString(),
  input: { id: "comment-id", body: "Written on a train" },
  ...over,
});
const remove = vi.fn();

function show(over: Partial<DriveSession>) {
  const session = {
    online: true,
    unavailable: false,
    checked: true,
    refused: false,
    pending: [],
    retry: vi.fn(),
    readPending: vi.fn(),
    receipts: { remove },
    ...over,
  } as unknown as DriveSession;
  render(
    <DriveContext.Provider value={session}>
      <DriveStatus />
    </DriveContext.Provider>,
  );
}
const notice = () =>
  screen.queryByText("1 change not synced yet", { selector: "summary" });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  remove.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("waits ten seconds before it mentions an edit made online", () => {
  show({ pending: [edit()] });
  expect(notice()).toBeNull();
  act(() => void vi.advanceTimersByTime(9_000));
  expect(notice()).toBeNull();
  act(() => void vi.advanceTimersByTime(1_000));
  expect(notice()).not.toBeNull();
  expect(screen.getByText("Comment")).toBeTruthy();
  expect(screen.queryByText("Review")).toBeNull();
});

it("says so at once when offline", () => {
  show({ online: false, pending: [edit()] });
  expect(notice()).not.toBeNull();
  expect(screen.getByRole("status").textContent).toBe(
    "Offline. 1 change not synced yet",
  );
});

it("shows the text of a refused edit, not its IDs, and dismisses it", () => {
  show({ refused: true, pending: [edit({ refused: true })] });
  const text = screen.getByLabelText<HTMLTextAreaElement>("Text of the change");
  expect(text.value).toBe("Written on a train");
  screen.getByText("Dismiss").click();
  expect(remove).toHaveBeenCalledExactlyOnceWith("a");
});

it("lets a person dismiss only the edit that has waited ten minutes", () => {
  show({
    pending: [
      edit({ at: new Date(NOW - 11 * 60_000).toISOString() }),
      edit({ actionId: "b", label: "SET_TITLE" }),
    ],
  });
  act(() => void vi.advanceTimersByTime(0));
  act(() => void vi.advanceTimersByTime(0));
  expect(screen.getAllByText("Review")).toHaveLength(1);
});
