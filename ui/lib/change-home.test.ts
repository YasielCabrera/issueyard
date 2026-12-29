// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { FakeIndexApi } from "../screens/testing/fake-index-api.js";
import type { AccountMembership } from "./account.js";
import { changeHome, HomeTooNewError } from "./change-home.js";
import { chosenHome } from "./home-store.js";
import type { OwnerMembership } from "./index-api.js";

const OLD = "https://old.example.com";
const NEW = "https://new.example.com";
const OWNER = "https://team.example.com";
const GONE = "https://gone.example.com";
const LOCAL = "http://127.0.0.1:7879";
const AT = "2026-12-01T10:00:00.000Z";

const registry = (n: number, ownerUrl = OWNER): AccountMembership => ({
  id: `m${n}`,
  workspaceId: `ws-${n}`,
  driveId: `drive-${n}`,
  ownerUrl,
  slug: `team-${n}`,
  name: `Team ${n}`,
  joinedAt: AT,
});
const answer = (n: number): OwnerMembership => ({
  workspaceId: `ws-${n}`,
  driveId: `drive-${n}`,
  slug: `team-${n}`,
  name: `Team ${n}`,
  role: "MEMBER",
  joinedAt: AT,
  restrictedDriveIds: [],
});

let fakes: Map<string, FakeIndexApi>;
let old: FakeIndexApi;
let next: FakeIndexApi;
let owner: FakeIndexApi;
let local: FakeIndexApi;

beforeEach(() => {
  localStorage.clear();
  fakes = new Map(
    [OLD, NEW, OWNER, GONE, LOCAL].map((o) => [o, new FakeIndexApi()]),
  );
  old = fakes.get(OLD)!;
  next = fakes.get(NEW)!;
  owner = fakes.get(OWNER)!;
  local = fakes.get(LOCAL)!;
  next.homeFake.homeUrl = NEW;
  old.account_ = {
    address: old.address,
    displayName: "Alice",
    homeUrl: OLD,
    driveId: "old-drive",
    documentId: "old-doc",
    memberships: [],
    createdAt: AT,
  };
  local.moveFake.attachReplica = () => true;
  local.moveFake.detachReplica = () => true;
});

const run = (memberships: AccountMembership[], extra = {}) =>
  changeHome({
    nextOrigin: NEW,
    next,
    old,
    preferences: { "issue.openMode": "page" },
    memberships,
    apiFor: (url) => fakes.get(new URL(url).origin)!,
    local,
    ...extra,
  });

describe("changing home", () => {
  // AC 04-15
  it("creates the account on the new home from the export, tells the old home and moves the replica", async () => {
    owner.membersFake.myMemberships = () => [answer(1)];
    const result = await run([registry(1)]);

    expect(next.calls[1]).toEqual({
      method: "createAccount",
      input: {
        import: {
          preferences: { "issue.openMode": "page" },
          memberships: [
            {
              workspaceId: "ws-1",
              driveId: "drive-1",
              ownerUrl: OWNER,
              slug: "team-1",
              name: "Team 1",
            },
          ],
        },
      },
    });
    expect(old.calls.find((c) => c.method === "changeHome")?.input).toEqual({
      homeUrl: NEW,
    });
    expect(result.oldHomeNotified).toBe(true);
    expect(result.unreachableOwners).toEqual([]);
    expect(local.calls).toEqual([
      {
        method: "attachReplica",
        input: { ownerUrl: NEW, driveId: "home-drive", membershipId: null },
      },
      { method: "detachReplica", input: { driveId: "old-drive" } },
    ]);
    expect(chosenHome()).toBe(NEW);
  });

  it("reconciles the new registry with what the owners answer", async () => {
    owner.membersFake.statuses.set("ws-2", { state: "REMOVED" });
    owner.membersFake.myMemberships = () => [answer(1), answer(3)];
    await run([registry(1), registry(2)]);
    const added = next.calls.filter((c) => c.method === "addMembership");
    expect(
      added.map((c) => (c.input as { workspaceId: string }).workspaceId),
    ).toEqual(["ws-3"]);
    expect(
      next.calls
        .filter((c) => c.method === "removeMembership")
        .map((c) => c.input),
    ).toEqual([{ workspaceId: "ws-2", driveId: "drive-2", ownerUrl: OWNER }]);
  });

  it("keeps the registry entries of an owner that doesn't answer, and names it", async () => {
    fakes.get(GONE)!.failNext("myMemberships", "NETWORK");
    fakes.get(GONE)!.membersFake.myMemberships = () => [];
    owner.membersFake.myMemberships = () => [answer(1)];
    const result = await run([registry(1), registry(2, GONE)]);
    expect(result.unreachableOwners).toEqual([GONE]);
    expect(next.calls.filter((c) => c.method === "removeMembership")).toEqual(
      [],
    );
  });

  it("goes on when the old home can't be told, and says so", async () => {
    owner.membersFake.myMemberships = () => [answer(1)];
    old.failNext("changeHome", "NETWORK");
    const result = await run([registry(1)]);
    expect(result.oldHomeNotified).toBe(false);
    expect(chosenHome()).toBe(NEW);
  });

  // AC 04-15
  it("changes nothing on the old home when the new one refuses the address", async () => {
    next.failNext("createAccount", "ACCOUNT_NOT_ALLOWED");
    await expect(run([registry(1)])).rejects.toMatchObject({
      code: "ACCOUNT_NOT_ALLOWED",
    });
    expect(old.calls.filter((c) => c.method === "changeHome")).toEqual([]);
    expect(local.calls).toEqual([]);
    expect(chosenHome()).toBeUndefined();
  });

  it("refuses a home that needs a newer build, before it touches anything", async () => {
    next.minimumClientVersion = "9.0.0";
    await expect(run([registry(1)])).rejects.toBeInstanceOf(HomeTooNewError);
    expect(next.calls.map((c) => c.method)).toEqual(["serverInfo"]);
  });

  it("changes home without a replica on a browser-only Connect", async () => {
    owner.membersFake.myMemberships = () => [answer(1)];
    await run([registry(1)], { local: undefined });
    expect(local.calls).toEqual([]);
  });
});
