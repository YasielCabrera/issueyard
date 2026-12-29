// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { createJournal, journal, matchFailures } from "./journal.js";

beforeEach(() => {
  localStorage.clear();
  journal.reset();
});
const action = (id: string) => ({
  id,
  type: "SET_DESCRIPTION",
  input: { description: id },
});

it("preserves concurrent tab edits and scopes conflicts to one account and drive", () => {
  const a = createJournal("alice:south:");
  const b = createJournal("alice:south:");
  const notify = vi.fn();
  const stop = b.subscribe(notify);
  expect(b.allUnapplied()).toEqual([]);
  a.record("doc", [action("first")]);
  b.record("doc", [action("second")]);
  a.fail("first", "STALE_REVISION");
  b.fail("second", "DENIED");
  window.dispatchEvent(
    new StorageEvent("storage", { key: "alice:south:first" }),
  );
  expect(notify).toHaveBeenCalledTimes(3);
  expect(b.staleDescription("doc")?.actionId).toBe("first");
  stop();
  const reboot = createJournal("alice:south:");
  expect(
    reboot
      .unapplied("doc")
      .map((entry) => entry.actionId)
      .sort(),
  ).toEqual(["first", "second"]);
  const history = [{ action: { id: "first" }, deniedReason: "denied" }];
  expect(matchFailures(history, reboot)).toHaveLength(1);
  for (const key of ["bob:south:", "alice:north:"]) {
    const other = createJournal(key);
    expect(other.unapplied("doc")).toEqual([]);
    expect(matchFailures(history, other)).toEqual([]);
  }
  reboot.dismiss("first");
  expect(
    createJournal("alice:south:")
      .unapplied("doc")
      .map((e) => e.actionId),
  ).toEqual(["second"]);
  expect(localStorage.getItem("issueyard:journal")).toBeNull();
});

it("retains the released desktop key and every existing entry", () => {
  const existing = {
    actionId: "old",
    type: "SET_TITLE",
    input: { title: "old title" },
    documentId: "doc",
    failed: "DENIED",
    at: new Date().toISOString(),
  };
  localStorage.setItem("issueyard:journal", JSON.stringify([existing]));
  const desktop = createJournal();
  desktop.record("doc", [action("new")]);
  expect(desktop.has("new")).toBe(true);
  expect(createJournal().unapplied("doc")).toEqual([existing]);
});
