// Changing the account's home (04 "Changing home"), as Connect runs it.
import { compareVersions } from "../../packages/agent-client/src/version.js";
import type { AccountMembership } from "./account.js";
import { CLIENT_VERSION } from "./client-gate.js";
import { chooseHome, rememberAccount } from "./home-store.js";
import type { AccountInfo, IndexApi } from "./index-api.js";

/** The new home refuses this build: `minimumClientVersion` is above its own version. */
export class HomeTooNewError extends Error {
  constructor(readonly minimum: string) {
    super(`The new home needs issueyard ${minimum} or later.`);
  }
}

export type ChangeHomeInput = {
  /** The new home's origin. */
  nextOrigin: string;
  next: IndexApi;
  /** The old home, which answers `changeHome`. */
  old: IndexApi;
  /** What the old home's account document holds. */
  preferences: Record<string, unknown>;
  memberships: readonly AccountMembership[];
  apiFor(url: string): IndexApi;
  /** The Switchboard of this desktop, which replicates the home drive. */
  local?: IndexApi;
};

export type ChangeHomeResult = {
  account: AccountInfo;
  /** False when the old home couldn't be told: other devices are pointed by hand. */
  oldHomeNotified: boolean;
  /** Owners that didn't answer `myMemberships`; the next start reconciles them. */
  unreachableOwners: string[];
};

/**
 * Steps 1 to 6 of "Changing home". Each step before `changeHome` can fail
 * and change nothing on the old home; a retry of `createAccount` is harmless
 * because an existing account is returned unchanged.
 */
export async function changeHome(
  input: ChangeHomeInput,
): Promise<ChangeHomeResult> {
  const info = await input.next.serverInfo();
  if (compareVersions(CLIENT_VERSION, info.minimumClientVersion) < 0)
    throw new HomeTooNewError(info.minimumClientVersion);

  const oldAccount = await input.old.account();
  const account = await input.next.createAccount({
    import: {
      preferences: input.preferences,
      memberships: input.memberships.map((m) => ({
        workspaceId: m.workspaceId,
        driveId: m.driveId,
        ownerUrl: m.ownerUrl,
        slug: m.slug,
        name: m.name,
      })),
    },
  });

  let oldHomeNotified = true;
  await input.old
    .changeHome({ homeUrl: input.nextOrigin })
    .catch(() => (oldHomeNotified = false));

  // The owners are the authority on who is a member: read them again.
  const unreachableOwners: string[] = [];
  const answers = new Map<string, Map<string, MembershipAnswer>>();
  for (const url of new Set(input.memberships.map((m) => m.ownerUrl))) {
    try {
      const owned = await input.apiFor(url).myMemberships();
      answers.set(
        new URL(url).origin,
        new Map(owned.map((m) => [m.workspaceId, { ...m, url }])),
      );
    } catch {
      unreachableOwners.push(new URL(url).origin);
    }
  }
  const registry = new Set(
    account.memberships
      .filter((m) => m.leftAt === null)
      .map((m) => m.workspaceId),
  );
  for (const [, owned] of answers)
    for (const [workspaceId, m] of owned)
      if (!registry.has(workspaceId))
        await input.next.addMembership({
          workspaceId,
          driveId: m.driveId,
          ownerUrl: m.url,
          slug: m.slug,
          name: m.name,
        });
  for (const m of input.memberships) {
    const owned = answers.get(new URL(m.ownerUrl).origin);
    if (owned && !owned.has(m.workspaceId) && registry.has(m.workspaceId)) {
      const status = await input
        .apiFor(m.ownerUrl)
        .membershipStatus({ workspaceId: m.workspaceId, driveId: m.driveId })
        .catch(() => undefined);
      if (status?.state === "REMOVED" || status?.state === "DELETED")
        await input.next.removeMembership({
          workspaceId: m.workspaceId,
          driveId: m.driveId,
          ownerUrl: m.ownerUrl,
        });
    }
  }

  if (input.local && oldAccount) {
    await input.local.attachReplica({
      ownerUrl: input.nextOrigin,
      driveId: account.driveId,
      membershipId: null,
    });
    await input.local.detachReplica({ driveId: oldAccount.driveId });
  }
  rememberAccount(account);
  chooseHome(input.nextOrigin);
  return {
    account: (await input.next.account()) ?? account,
    oldHomeNotified,
    unreachableOwners,
  };
}

type MembershipAnswer = {
  driveId: string;
  slug: string;
  name: string;
  url: string;
};
