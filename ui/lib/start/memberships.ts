// Owner: lane L2. For each owner the account knows, asks `myMemberships` and adds a missing membership to the home with `addMembership` (04-11).
import { readLocal, writeLocal } from "../local-store.js";
import type { StartContext, StartTask } from "./context.js";

const PENDING = "pending-owners";

/** Owner URLs an accepted invite named before the home registered the workspace (04 "Invitations", step 3). */
export async function pendingOwners(): Promise<string[]> {
  return (await readLocal<string[]>(PENDING)) ?? [];
}

export async function rememberPendingOwner(url: string): Promise<void> {
  const known = await pendingOwners();
  if (!known.includes(url)) await writeLocal(PENDING, [...known, url]);
}

export async function forgetPendingOwner(url: string): Promise<void> {
  const known = await pendingOwners();
  if (known.includes(url))
    await writeLocal(
      PENDING,
      known.filter((entry) => entry !== url),
    );
}

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

/**
 * Every owner in the registry plus the pending ones is asked for the
 * workspaces it lists for this account, and the home gets each one it
 * lacks. Both calls are idempotent, an unreachable owner is skipped until
 * the next start, and a failed `addMembership` leaves the owner pending.
 */
export const syncMemberships: StartTask = async (context) => {
  const pending = await pendingOwners();
  const owners = new Set<string>();
  for (const url of [
    ...context.memberships.map((m) => m.ownerUrl),
    ...pending,
  ]) {
    const origin = originOf(url);
    if (origin) owners.add(origin);
  }
  const known = new Set(context.memberships.map((m) => m.workspaceId));
  for (const owner of owners) await reconcile(context, owner, known, pending);
};

async function reconcile(
  context: StartContext,
  owner: string,
  known: Set<string>,
  pending: string[],
) {
  let listed;
  try {
    listed = await context.apiFor(owner).myMemberships();
  } catch {
    return;
  }
  let complete = true;
  for (const membership of listed) {
    if (known.has(membership.workspaceId)) continue;
    try {
      await context.api.addMembership({
        workspaceId: membership.workspaceId,
        driveId: membership.driveId,
        ownerUrl: owner,
        slug: membership.slug,
        name: membership.name,
      });
      known.add(membership.workspaceId);
    } catch {
      complete = false;
    }
  }
  if (complete && pending.some((url) => originOf(url) === owner))
    for (const url of pending)
      if (originOf(url) === owner) await forgetPendingOwner(url);
}
