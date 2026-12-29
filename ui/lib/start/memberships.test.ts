import { afterEach, describe, expect, it } from "vitest";
import type { AccountMembership } from "../account.js";
import type { IndexApi, OwnerMembership } from "../index-api.js";
import { FakeIndexApi } from "../../screens/testing/fake-index-api.js";
import type { StartContext } from "./context.js";
import {
  forgetPendingOwner,
  pendingOwners,
  rememberPendingOwner,
  syncMemberships,
} from "./memberships.js";

const OWNER = "https://home.example.dev";
const OTHER = "https://team.example.dev";

const listed = (id: string, slug: string): OwnerMembership => ({
  workspaceId: id,
  driveId: `drive-${id}`,
  slug,
  name: slug,
  role: "MEMBER",
  joinedAt: "2026-12-01T00:00:00.000Z",
  restrictedDriveIds: [],
});

const registered = (id: string, ownerUrl = OWNER): AccountMembership => ({
  id: `m-${id}`,
  workspaceId: id,
  driveId: `drive-${id}`,
  ownerUrl,
  slug: id,
  name: id,
  joinedAt: "2026-12-01T00:00:00.000Z",
  leftAt: null,
});

afterEach(async () => {
  for (const url of [OWNER, OTHER]) await forgetPendingOwner(url);
});

/** A home whose registry dedupes by workspace, as the account document does, and owners that list what they hold. */
function world(
  owners: Record<string, OwnerMembership[] | "unreachable">,
  registry: AccountMembership[] = [],
) {
  const home = new FakeIndexApi();
  const added: string[] = [];
  home.homeFake.addMembership = (input) => {
    added.push(input.workspaceId);
    if (!registry.some((m) => m.workspaceId === input.workspaceId))
      registry.push(registered(input.workspaceId, input.ownerUrl));
    return home.account_!;
  };
  home.account_ = {
    address: home.address,
    displayName: "Alice",
    homeUrl: OWNER,
    driveId: "d",
    documentId: "a",
    memberships: [],
    createdAt: "2026-12-01T00:00:00.000Z",
  };
  const asked: string[] = [];
  const context = (): StartContext => ({
    api: home,
    memberships: [...registry],
    devices: [],
    homeUrl: null,
    local: undefined,
    localOrigin: undefined,
    apiFor: (url): IndexApi => {
      const owner = new FakeIndexApi();
      owner.membersFake.myMemberships = () => {
        asked.push(url);
        const rows = owners[url];
        if (!Array.isArray(rows)) throw new Error("unreachable");
        return rows;
      };
      return owner;
    },
  });
  return { home, registry, added, asked, context };
}

describe("syncMemberships", () => {
  // AC 04-11
  it("adds the workspace the home doesn't list, once, however often it runs", async () => {
    const w = world({ [OWNER]: [listed("w1", "w1"), listed("w2", "w2")] }, [
      registered("w1"),
    ]);
    await syncMemberships(w.context());
    expect(w.added).toEqual(["w2"]);
    expect(w.registry.map((m) => m.workspaceId)).toEqual(["w1", "w2"]);
    expect(w.registry.find((m) => m.workspaceId === "w2")).toMatchObject({
      ownerUrl: OWNER,
      driveId: "drive-w2",
    });

    // The next start, and one that read the registry before the first add landed.
    await syncMemberships(w.context());
    await syncMemberships({ ...w.context(), memberships: [registered("w1")] });
    expect(w.registry.filter((m) => m.workspaceId === "w2")).toHaveLength(1);
  });

  // AC 04-11
  it("finds the workspace of an accepted invite whose addMembership failed, through the pending owner", async () => {
    await rememberPendingOwner(OWNER);
    const w = world({ [OWNER]: [listed("w9", "joined")] });
    await syncMemberships(w.context());
    expect(w.asked).toEqual([OWNER]);
    expect(w.registry.map((m) => m.workspaceId)).toEqual(["w9"]);
    expect(await pendingOwners()).toEqual([]);
  });

  it("retries a pending owner when the first listing arrives before its drive links", async () => {
    await rememberPendingOwner(OTHER);
    const rows: OwnerMembership[] = [];
    const w = world({ [OTHER]: rows });
    await syncMemberships(w.context());
    expect(w.registry).toEqual([]);
    expect(await pendingOwners()).toEqual([OTHER]);

    rows.push(listed("w9", "joined"));
    await syncMemberships(w.context());
    await syncMemberships(w.context());
    expect(w.added).toEqual(["w9"]);
    expect(w.registry.map((m) => m.driveId)).toEqual(["drive-w9"]);
    expect(await pendingOwners()).toEqual([]);
  });

  it("leaves a pending owner alone if the session ends during registration", async () => {
    await rememberPendingOwner(OTHER);
    const w = world({ [OTHER]: [listed("w9", "joined")] });
    const context = { ...w.context(), current: () => !w.added.length };
    await syncMemberships(context);
    expect(w.added).toEqual(["w9"]);
    expect(await pendingOwners()).toEqual([OTHER]);

    await syncMemberships(w.context());
    expect(w.added).toEqual(["w9"]);
    expect(await pendingOwners()).toEqual([]);
  });

  // AC 04-11
  it("asks each owner of the registry once, and skips one it can't reach until the next start", async () => {
    await rememberPendingOwner(OTHER);
    const w = world(
      { [OWNER]: "unreachable", [OTHER]: [listed("w5", "team")] },
      [registered("w1"), registered("w2")],
    );
    await syncMemberships(w.context());
    expect(w.asked).toEqual([OWNER, OTHER]);
    expect(w.added).toEqual(["w5"]);
  });

  // AC 04-11
  it("keeps the owner pending while the home still refuses the membership", async () => {
    await rememberPendingOwner(OWNER);
    const w = world({ [OWNER]: [listed("w9", "joined")] });
    w.home.failNext("addMembership", "UNKNOWN");
    await syncMemberships(w.context());
    expect(w.registry).toEqual([]);
    expect(await pendingOwners()).toEqual([OWNER]);

    await syncMemberships(w.context());
    expect(w.registry.map((m) => m.workspaceId)).toEqual(["w9"]);
    expect(await pendingOwners()).toEqual([]);
  });

  // AC 04-11
  it("does nothing for an account with no owner to ask", async () => {
    const w = world({});
    await syncMemberships(w.context());
    expect(w.asked).toEqual([]);
    expect(w.home.calls).toEqual([]);
  });
});
