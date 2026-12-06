// What the move test of the topology shares: a workspace that desktop A owns,
// the phases of `moveWorkspace` on each Switchboard, Connect's second remote
// that carries the drives to the cloud, and the counts that tell the two
// copies apart.
import { DriveCollectionId, PollBehavior } from "@powerhousedao/reactor";
import { expect } from "vitest";
import { generateId } from "document-model";
import { readOperations } from "../harness/two-reactors/index.ts";
import type { ClientPeer } from "../harness/two-reactors/index.ts";
import { callIndex, type Hosted } from "./replica-steps.ts";
import { eventually, type Desktop, type World } from "./world.ts";

export type Identity = { address: string; appKey: string; url: string };

const MOVE = `mutation ($workspaceId: PHID!, $phase: MovePhase!, $peerUrl: URL!) {
  moveWorkspace(workspaceId: $workspaceId, phase: $phase, peerUrl: $peerUrl) {
    phase pendingOperations switchboard { address appKey url }
  }
}`;

/** A workspace and projects on a desktop, owned by its account. */
export async function desktopWorkspace(
  desktop: Desktop,
  slug: string,
  keys: string[] = ["MV"],
): Promise<Hosted & { projectIds: string[] }> {
  const alice = desktop.owner;
  await callIndex(desktop.url, alice, "mutation { createAccount { address } }");
  const created = await callIndex<{
    createWorkspace: { workspaceId: string; driveId: string };
  }>(
    desktop.url,
    alice,
    `mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId driveId } }`,
    { slug },
  );
  expect(created.errors).toBeUndefined();
  const { workspaceId, driveId } = created.data!.createWorkspace;
  const projectIds: string[] = [];
  for (const key of keys) {
    const project = await callIndex<{ createProject: { projectId: string } }>(
      desktop.url,
      alice,
      `mutation ($workspaceId: PHID!, $key: String!) { createProject(input: { workspaceId: $workspaceId, key: $key, name: $key }) { projectId } }`,
      { workspaceId, key },
    );
    expect(project.errors).toBeUndefined();
    projectIds.push(project.data!.createProject.projectId);
  }
  return { workspaceId, driveId, projectId: projectIds[0], projectIds };
}

/** One phase of `moveWorkspace` on the Switchboard at `url`, as the owner. */
export async function phase(
  world: World,
  url: string,
  workspaceId: string,
  name: "PREPARE" | "FREEZE" | "FINALIZE" | "CANCEL",
  peerUrl: string,
) {
  return callIndex<{
    moveWorkspace: { phase: string; switchboard: Identity | null };
  }>(url, world.desktops.a.owner, MOVE, {
    workspaceId,
    phase: name,
    peerUrl,
  });
}

/**
 * Connect's second remote for the drive: the cloud, beside the desktop the
 * peer already syncs with. The cloud doesn't hold the drive yet, so no
 * exchange has told the remote what the cloud supports, and a remote with an
 * unknown peer holds every document back as if the peer ran base-reducer 1 or
 * 2. The manifest of the desktop's remote, the same release (15 "Move a
 * workspace to a cloud home", step 1), is passed to `add`.
 */
export async function carry(
  peer: ClientPeer,
  graphqlUrl: string,
  driveId: string,
): Promise<string> {
  const name = `${peer.name}-carry-${driveId}`;
  const collection = DriveCollectionId.forDrive(driveId);
  const manifest = peer.syncManager
    .list()
    .find((remote) => remote.meta.collectionId.equals(collection))?.meta
    .peer?.manifest;
  await peer.syncManager.add(
    name,
    collection,
    {
      type: "gql",
      parameters: {
        url: graphqlUrl,
        fetchFn: peer.link.fetch,
        retryBaseDelayMs: 50,
        retryMaxDelayMs: 250,
      },
    },
    undefined,
    undefined,
    undefined,
    manifest,
  );
  return name;
}

/** Asks every remote of the peer for what it hasn't pulled yet. */
export function pullAll(peer: ClientPeer) {
  for (const remote of peer.syncManager.list())
    peer.syncManager.triggerPull(remote.meta.name);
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
      count += (await readOperations(peer.client, id, scope).catch(() => []))
        .length;
  }
  return { documents: documents.size, operations: count };
}

const timeOf = (raw: string) =>
  /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);

/** Operations signed with `appKey` at or after `sinceMs`. */
export async function signedSince(
  peer: ClientPeer,
  ids: string[],
  appKey: string,
  sinceMs: number,
) {
  let count = 0;
  for (const id of ids)
    for (const scope of ["global", "document", "auth"])
      count += (
        await readOperations(peer.client, id, scope).catch(() => [])
      ).filter(
        (entry) =>
          entry.signerAppKey === appKey &&
          timeOf(entry.timestampUtcMs) >= sinceMs,
      ).length;
  return count;
}

export const newSlug = (prefix: string) =>
  `${prefix}-${generateId().slice(0, 4).toLowerCase()}`;

export { eventually };
