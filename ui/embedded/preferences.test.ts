// @vitest-environment happy-dom
import { afterEach, it, expect } from "vitest";
import { drivePreferences } from "../lib/account.js";
import { draftKey } from "./draft.js";
import { previousDrafts } from "./recover-drafts.js";
import { workspaceData, workspace } from "../screens/testing/documents.js";
const owner = {
  driveId: "D",
  workspaceId: "W",
  name: "Org",
  slug: "org",
  origin: "https://org.example",
  appKey: "bot",
};
afterEach(() => localStorage.clear());
it("persists personal view settings in only this drive and account, using the account merge rules", () => {
  const preferences = drivePreferences("A", owner);
  preferences.set({ key: "issue.openMode", value: "page" });
  preferences.set({
    key: "favorites",
    scope: "W",
    itemId: "v",
    value: { id: "v", kind: "view", position: 1 },
  });
  expect(drivePreferences("a", owner).snapshot()).toMatchObject({
    preferences: { "issue.openMode": "page", favorites: { W: [{ id: "v" }] } },
  });
  for (const other of [
    drivePreferences("B", owner),
    drivePreferences("A", { ...owner, driveId: "E" }),
    drivePreferences("A", { ...owner, appKey: "other" }),
  ])
    expect(other.snapshot()).toMatchObject({ preferences: {} });
});
it("recovers only this user's unsent forms and keeps other drives' text intact", () => {
  const scope = workspaceData(workspace());
  const key = draftKey(scope, "new", "issue");
  localStorage.setItem(
    key,
    JSON.stringify({ name: "Unsent", description: "Milestone" }),
  );
  localStorage.setItem(
    draftKey({ ...scope, driveId: "other" }, "new", "issue"),
    JSON.stringify({ name: "Other" }),
  );
  localStorage.setItem(
    draftKey(scope, "id", "comment"),
    JSON.stringify({ body: "Read by the normal comment composer" }),
  );
  expect(previousDrafts(scope, localStorage)).toEqual([
    expect.objectContaining({ key, text: "Unsent\nMilestone" }),
  ]);
  expect(localStorage.length).toBe(3);
});
