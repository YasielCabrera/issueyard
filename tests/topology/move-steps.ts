// What the move test of the topology shares: the phases of `moveWorkspace` on
// each Switchboard, and the counts that tell the two copies apart.
import { generateId } from "document-model";
import { readOperations } from "../harness/two-reactors/index.ts";
import type { ClientPeer } from "../harness/two-reactors/index.ts";
import { callIndex } from "./replica-steps.ts";
import type { World } from "./world.ts";

type Identity = { address: string; appKey: string; url: string };

const MOVE = `mutation ($workspaceId: PHID!, $phase: MovePhase!, $peerUrl: URL!) {
  moveWorkspace(workspaceId: $workspaceId, phase: $phase, peerUrl: $peerUrl) {
    phase pendingOperations switchboard { address appKey url }
  }
}`;

/** One phase of `moveWorkspace` on the Switchboard at `url`, as the owner. */
export async function phase(
  world: World,
  url: string,
  workspaceId: string,
  name: "PREPARE" | "FREEZE" | "FINALIZE" | "CANCEL",
  peerUrl: string,
) {
  return callIndex<{
    moveWorkspace: {
      phase: string;
      pendingOperations: number;
      switchboard: Identity | null;
    };
  }>(url, world.desktops.a.owner, MOVE, {
    workspaceId,
    phase: name,
    peerUrl,
  });
}

/** The UI repeats PREPARE after FREEZE to admit the incoming drive. */
export async function arrivedAtOwner(world: World, workspaceId: string) {
  const response = await phase(
    world,
    world.homeUrl,
    workspaceId,
    "PREPARE",
    world.desktops.a.url,
  );
  if (response.errors?.length) throw new Error(JSON.stringify(response.errors));
  return response.data?.moveWorkspace.pendingOperations === 0;
}

/** Operations of every scope on `ids`, as `peer` holds them. */
export async function operationCount(peer: ClientPeer, ids: string[]) {
  let count = 0;
  const documents = new Set<string>();
  for (const id of ids) {
    const document = await peer.client.read.get(id).catch(() => null);
    if (!document) continue;
    documents.add(id);
    for (const scope of ["global", "document", "auth"])
      count += (await readOperations(peer.client, id, scope)).length;
  }
  return { documents: documents.size, operations: count };
}

export const newSlug = (prefix: string) =>
  `${prefix}-${generateId().slice(0, 4).toLowerCase()}`;
