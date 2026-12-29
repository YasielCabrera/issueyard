// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { accessKey, recordAccess } from "../../ui/lib/organization-access.js";

const organization = {
  origin: "https://owner.example",
  appKey: "key",
  workspaceId: "w",
  driveId: "d",
  name: "North",
  slug: "north",
};
afterEach(() => localStorage.clear());

it("retains an authoritative removal until this same owner re-confirms this account", () => {
  const key = accessKey("ALICE", organization);
  recordAccess(key, null, "REMOVED");
  const first = localStorage.getItem(key);
  expect(first).toBeTruthy();
  expect(accessKey("alice", organization)).toBe(key);
  expect(localStorage.getItem(accessKey("bob", organization))).toBeNull();
  for (const override of [
    { driveId: "other" },
    { workspaceId: "other" },
    { appKey: "other" },
    { origin: "https://other.example" },
  ]) {
    expect(
      localStorage.getItem(
        accessKey("alice", { ...organization, ...override }),
      ),
    ).toBeNull();
  }
  recordAccess(key, first, "UNKNOWN");
  expect(localStorage.getItem(key)).toBe(first);
  recordAccess(key, first, "DELETED");
  const second = localStorage.getItem(key);
  expect(second).toBeTruthy();
  expect(second).not.toBe(first);
  recordAccess(key, first, "MEMBER");
  expect(localStorage.getItem(key)).toBe(second);
  recordAccess(key, second, "MEMBER");
  expect(localStorage.getItem(key)).toBeNull();
});
