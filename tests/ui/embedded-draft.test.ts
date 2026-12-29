// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { draftKey } from "../../ui/embedded/draft.js";
import { draftSlot } from "../../ui/lib/draft.js";
import type { DriveScope } from "../../ui/lib/drive-session.js";

function scope(
  me = "alice",
  driveId = "one",
  url = "https://owner.example",
  appKey = "a",
) {
  return {
    me,
    driveId,
    workspace: {
      header: { id: "org" },
      state: { global: { switchboard: { url, appKey } } },
    },
  } as DriveScope;
}

afterEach(() => localStorage.clear());

it("does not carry a draft across people, drives, owner keys, servers, documents or fields", () => {
  const key = draftKey(scope(), "issue1", "comment");
  const draft = draftSlot(key, localStorage);
  expect(draft.change(JSON.stringify("Still writing"))).toBe(true);
  for (const other of [
    draftKey(scope("bob"), "issue1", "comment"),
    draftKey(scope("alice", "two"), "issue1", "comment"),
    draftKey(
      scope("alice", "one", "https://second.example"),
      "issue1",
      "comment",
    ),
    draftKey(
      scope("alice", "one", "https://owner.example", "b"),
      "issue1",
      "comment",
    ),
    draftKey(scope(), "issue2", "comment"),
    draftKey(scope(), "issue1", "title"),
  ])
    expect(draftSlot(other, localStorage).read("")).toBe("");
  expect(draftSlot(key, localStorage).read("")).toBe("Still writing");
});
it("does not erase a concurrent tab's newer text when an earlier send completes", () => {
  const one = draftSlot("key", localStorage);
  one.change(JSON.stringify("first"));
  const two = draftSlot("key", localStorage);
  two.change(JSON.stringify("second"));
  expect(one.change(null)).toBe(false);
  expect(one.change(JSON.stringify("other"))).toBe(false);
  expect(draftSlot("key", localStorage).read("")).toBe("second");
  expect(two.change(null)).toBe(true);
  expect(localStorage.getItem("key")).toBeNull();
});
