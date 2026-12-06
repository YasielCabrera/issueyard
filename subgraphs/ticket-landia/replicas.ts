/** Owner: lane L7a. Replicas on the local Switchboard (02 "Replicas"; 18 `attachReplica`, `detachReplica`). */
import type { AdminContext } from "./admin.js";
import type { SubgraphHost } from "./sharing-types.js";

/** Adds the remote with the device's bearer token and records it to add again at start. Idempotent. */
export function attachReplica(
  _ctx: AdminContext,
  _host: SubgraphHost,
  _args: { ownerUrl: string; driveId: string; membershipId?: string | null },
): Promise<boolean> {
  throw new Error("not built: attachReplica");
}

/** Removes the remote, its record and the replicated drive. */
export function detachReplica(
  _ctx: AdminContext,
  _host: SubgraphHost,
  _args: { driveId: string },
): Promise<boolean> {
  throw new Error("not built: detachReplica");
}
