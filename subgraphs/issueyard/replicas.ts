/** Owner: lane L7a. Replicas on the local Switchboard (02 "Replicas"; 18 `attachReplica`, `detachReplica`). */
import {
  deleteReplica,
  listReplicas,
  saveReplica,
  sharing,
} from "../../processors/sharing/index.js";
import type { RemoteRecord } from "@powerhousedao/reactor";
import {
  childrenOfType,
  documentsOf,
  linkedIds,
  primaryDrive,
  registeredProjectDrive,
} from "./drive-graph.js";
import { requireSecureUrl, sameOrigin } from "./origins.js";
import { verifyReplicaOwner, type ReplicaAccess } from "./replica-owner.js";
import { serialized } from "./serialized.js";
import type { AdminContext, WorkspaceState } from "./admin.js";
import { forbidden, invalid } from "./errors.js";
import type { SubgraphHost } from "./sharing-types.js";

/**
 * `DriveCollectionId.forDrive(driveId)`, built here: the class lives in
 * `@powerhousedao/reactor`, a package with a native addon that `ph build`
 * refuses to bundle from a project that lists it only in devDependencies.
 * The key is the wire form, `drive.<branch>.<driveId>`.
 */
export function collectionOf(driveId: string, branch = "main") {
  const key = `drive.${branch}.${driveId}`;
  return {
    driveId,
    branch,
    key,
    toString: () => key,
    equals: (other: { key: string }) => other.key === key,
  } as never;
}

type ReplicaContext = Pick<
  AdminContext,
  "caller" | "host" | "url" | "index" | "botRead" | "now"
>;
type Transport = {
  pending: Map<string, RemoteRecord>;
  resume(
    name: string,
    endpoint: string,
    verify: (access: ReplicaAccess, current?: string) => Promise<string>,
    signal?: AbortSignal,
  ): Promise<string>;
  active(name: string): boolean;
  close(): void;
  pause(name: string): void;
};
function transport(host: SubgraphHost): Transport | undefined {
  return Reflect.get(
    host.syncManager,
    Symbol.for("issueyard.replica-transport"),
  ) as Transport | undefined;
}

/** The remote of a drive; one per drive, so a retry finds it. */
const remoteName = (driveId: string) => `replica:${driveId}`;

/**
 * Only the account the Switchboard is signed in as (the device's own
 * account) manages its replicas: a hosted Switchboard signs in as a bot, so
 * nobody passes there.
 */
function requireLocalAccount(context: ReplicaContext): void {
  const own = context.host.address?.toLowerCase();
  if (!own || own !== context.caller) forbidden("local account");
}

function remoteOf(host: SubgraphHost, name: string) {
  return host.syncManager.list().find((remote) => remote.meta.name === name);
}

const conflict = (): never =>
  invalid(
    "driveId",
    "This drive already belongs to a different organization or server. Its data and connection were preserved.",
  );

/** Existing drives require positive evidence of a different, matching owner.
 * A record in the replica table alone is insufficient, including after restart. */
async function verifyRemote(
  ctx: ReplicaContext,
  driveId: string,
  owner: string,
) {
  const read = ctx.botRead;
  const root = (await documentsOf(read, { ids: [driveId] })).at(0);
  if (!root) return;
  if (
    root.header.id !== driveId ||
    !["powerhouse/reactor-drive", "powerhouse/document-drive"].includes(
      root.header.documentType,
    )
  )
    return conflict();
  const workspaces = await childrenOfType(read, driveId, "issueyard/workspace");
  const accounts = await childrenOfType(read, driveId, "issueyard/account");
  if (workspaces.length + accounts.length > 1) return conflict();
  if (workspaces.length === 1) {
    const doc = workspaces[0];
    const state = (doc.state as unknown as { global: WorkspaceState }).global;
    if (
      state.switchboard.appKey === ctx.host.key ||
      !state.switchboard.url ||
      !sameOrigin(state.switchboard.url, owner) ||
      (await primaryDrive(ctx, doc.header.id)) !== driveId
    )
      return conflict();
    return state.switchboard.appKey;
  }
  const projects = await childrenOfType(read, driveId, "issueyard/project");
  if (accounts.length === 1 && !projects.length) {
    const state = (
      accounts[0].state as unknown as {
        global: { address: string; homeUrl: string };
      }
    ).global;
    const parents = await linkedIds(read, accounts[0].header.id, "incoming");
    if (
      state.address.toLowerCase() === ctx.caller &&
      sameOrigin(state.homeUrl, owner) &&
      parents.length === 1 &&
      parents[0] === driveId
    )
      return;
    return conflict();
  }
  if (accounts.length || projects.length !== 1) return conflict();
  const project = (
    projects[0].state as unknown as {
      global: { workspaceId: string; restricted: boolean };
    }
  ).global;
  if (!project.restricted || !project.workspaceId) return conflict();
  const workspace = await read.get(project.workspaceId);
  const state = (workspace.state as unknown as { global: WorkspaceState })
    .global;
  if (
    workspace.header.documentType !== "issueyard/workspace" ||
    state.switchboard.appKey === ctx.host.key ||
    !state.switchboard.url ||
    !sameOrigin(state.switchboard.url, owner)
  )
    return conflict();
  const registered = state.projects.filter(
    (p) => p.projectId === projects[0].header.id || p.driveId === driveId,
  );
  if (
    registered.length !== 1 ||
    registered[0].projectId !== projects[0].header.id ||
    registered[0].driveId !== driveId ||
    !(await registeredProjectDrive(
      read,
      project.workspaceId,
      await primaryDrive(ctx, project.workspaceId),
      registered[0],
    ))
  )
    return conflict();
  return state.switchboard.appKey;
}

type Attach = {
  ownerUrl: string;
  driveId: string;
  membershipId?: string | null;
  expectedAppKey?: string | null;
};

export function attachReplica(
  ctx: ReplicaContext,
  host: SubgraphHost,
  args: Attach,
) {
  return serialized(remoteName(args.driveId), () =>
    connect(ctx, host, args, false),
  );
}

async function connect(
  ctx: ReplicaContext,
  host: SubgraphHost,
  args: Attach,
  restarting: boolean,
  signal?: AbortSignal,
): Promise<boolean> {
  requireLocalAccount(ctx);
  const target = requireSecureUrl("ownerUrl", args.ownerUrl);
  if (target.pathname !== "/" || target.hash || target.search)
    invalid("ownerUrl", "Enter the Switchboard origin.");
  if (
    !args.driveId ||
    /[./?#:\\]/.test(args.driveId) ||
    args.driveId === "issueyard-system"
  )
    return conflict();
  const owner = target.origin;
  if (ctx.url && sameOrigin(ctx.url, owner))
    invalid("ownerUrl", "This Switchboard can't replicate itself.");
  const name = remoteName(args.driveId);
  const db = await sharing();
  const saved = (await listReplicas(db)).find(
    (row) => row.driveId === args.driveId,
  );
  if (restarting && !saved) return false;
  const control = transport(host);
  const previous = control?.pending.get(name);
  const known = remoteOf(host, name);
  const graphql = owner + "/graphql";
  const binding = known?.meta ?? previous;
  if (
    (saved && !sameOrigin(saved.ownerUrl, owner)) ||
    (binding &&
      (binding.collectionId.key !== "drive.main." + args.driveId ||
        (binding.channelConfig.parameters as { url?: string }).url !== graphql))
  )
    return conflict();
  const localKey = await verifyRemote(ctx, args.driveId, owner);
  const storedKey = (
    binding?.channelConfig.parameters as
      | { issueyardOwnerKey?: string }
      | undefined
  )?.issueyardOwnerKey;
  const keys = new Set(
    [localKey, storedKey, args.expectedAppKey].filter(
      (key): key is string => !!key,
    ),
  );
  if (keys.size > 1 || keys.has(ctx.host.key)) return conflict();
  const expected = keys.values().next().value;
  signal?.throwIfAborted();
  try {
    const ownerKey = await control?.resume(
      name,
      graphql,
      (access, held) => {
        if (held && expected && expected !== held) return conflict();
        return verifyReplicaOwner(
          {
            origin: owner,
            driveId: args.driveId,
            localKey: ctx.host.key,
            expected: expected ?? held,
          },
          access,
        );
      },
      signal,
    );
    signal?.throwIfAborted();
    if (!saved)
      await saveReplica(db, {
        driveId: args.driveId,
        ownerUrl: owner,
        membershipId: args.membershipId ?? null,
        createdAt: ctx.now(),
      });
    if (known) {
      host.syncManager.triggerPull(name);
      return true;
    }
    await host.syncManager.add(
      name,
      collectionOf(args.driveId),
      {
        type: "gql",
        parameters: {
          url: graphql,
          ...(ownerKey ? { issueyardOwnerKey: ownerKey } : {}),
        },
      },
      previous?.filter,
      previous?.options,
      previous?.id,
      previous?.peer?.manifest,
    );
    control?.pending.delete(name);
    return true;
  } catch (error) {
    control?.pause(name);
    throw error;
  }
}

/** Recover interrupted registration as well as persisted channels. An
 * unpaired channel stays dormant. Failures never block other drives. */
export async function restoreReplicas(
  ctx: ReplicaContext,
  host: SubgraphHost,
  signal: AbortSignal,
) {
  const control = transport(host);
  if (!control) return;
  const records = await listReplicas(await sharing());
  const stopped = () => signal.aborted;
  await Promise.all(
    records.map(async (row) => {
      const name = remoteName(row.driveId);
      if (control.active(name) || signal.aborted) return;
      try {
        await serialized(name, () =>
          control.active(name) || signal.aborted
            ? Promise.resolve(false)
            : connect(ctx, host, row, true, signal),
        );
      } catch {
        if (!stopped())
          console.warn(
            "An Issueyard replica is waiting for a verified owner connection.",
          );
      }
    }),
  );
}

export function stopReplicas(host: SubgraphHost) {
  transport(host)?.close();
}

/** Disconnect delivery, keeping every document and the channel's recovery data. */
export function detachReplica(
  ctx: ReplicaContext,
  host: SubgraphHost,
  args: { driveId: string },
): Promise<boolean> {
  return serialized(remoteName(args.driveId), async () => {
    requireLocalAccount(ctx);
    const db = await sharing();
    const row = (await listReplicas(db)).find(
      (r) => r.driveId === args.driveId,
    );
    if (!row) return false;
    const name = remoteName(args.driveId);
    const control = transport(host);
    control?.pause(name);
    const localKey = await verifyRemote(ctx, args.driveId, row.ownerUrl);
    if (localKey === ctx.host.key) return conflict();
    if (!control && remoteOf(host, name)) {
      // A host without pause support may only discard an empty transport.
      if ((await documentsOf(ctx.botRead, { ids: [args.driveId] })).length)
        return conflict();
      await host.syncManager.remove(name);
    }
    await deleteReplica(db, args.driveId);
    return true;
  });
}
