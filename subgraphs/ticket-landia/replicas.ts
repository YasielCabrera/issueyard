/** Owner: lane L7a. Replicas on the local Switchboard (02 "Replicas"; 18 `attachReplica`, `detachReplica`). */
import {
  deleteReplica,
  listReplicas,
  saveReplica,
} from "../../processors/sharing/replicas.js";
import { sharing } from "../../processors/sharing/factory.js";
import type { AdminContext } from "./admin.js";
import { forbidden, invalid } from "./errors.js";
import type { SubgraphHost } from "./sharing-types.js";

/**
 * `DriveCollectionId.forDrive(driveId)`, built here: the class lives in
 * `@powerhousedao/reactor`, a package with a native addon that `ph build`
 * refuses to bundle from a project that lists it only in devDependencies.
 * The key is the wire form, `drive.<branch>.<driveId>`.
 */
function collectionOf(driveId: string, branch = "main") {
  const key = `drive.${branch}.${driveId}`;
  return {
    driveId,
    branch,
    key,
    toString: () => key,
    equals: (other: { key: string }) => other.key === key,
  } as never;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The remote of a drive; one per drive, so a retry finds it. */
const remoteName = (driveId: string) => `replica:${driveId}`;

/**
 * Only the account the Switchboard is signed in as (the device's own
 * account) manages its replicas: a hosted Switchboard signs in as a bot, so
 * nobody passes there.
 */
function requireLocalAccount(context: AdminContext): void {
  const own = context.host.address?.toLowerCase();
  if (!own || own !== context.caller) forbidden("local account");
}

/** The owner's GraphQL endpoint; the origin must be `https` or loopback (14 §5). */
function graphqlUrlOf(ownerUrl: string): { origin: string; graphql: string } {
  let url: URL;
  try {
    url = new URL(ownerUrl);
  } catch {
    return invalid("ownerUrl", "The owner URL isn't a URL.");
  }
  const local = url.protocol === "http:" && LOOPBACK.has(url.hostname);
  if (url.protocol !== "https:" && !local)
    invalid(
      "ownerUrl",
      "A replica attaches to an owner over https, or on this computer.",
    );
  return { origin: url.origin, graphql: `${url.origin}/graphql` };
}

function remoteOf(host: SubgraphHost, name: string) {
  return host.syncManager.list().find((remote) => remote.meta.name === name);
}

const urlOfRemote = (remote: ReturnType<typeof remoteOf>) =>
  (remote?.meta.channelConfig.parameters as { url?: unknown } | undefined)?.url;

/** Adds the remote with the device's bearer token and records it to add again at start. Idempotent. */
export async function attachReplica(
  ctx: AdminContext,
  host: SubgraphHost,
  args: { ownerUrl: string; driveId: string; membershipId?: string | null },
): Promise<boolean> {
  requireLocalAccount(ctx);
  const owner = graphqlUrlOf(args.ownerUrl);
  if (ctx.url && new URL(ctx.url).origin === owner.origin)
    invalid("ownerUrl", "This Switchboard can't replicate itself.");
  const name = remoteName(args.driveId);
  const known = remoteOf(host, name);
  if (known && urlOfRemote(known) !== owner.graphql) {
    await host.syncManager.remove(name);
  }
  if (!known || urlOfRemote(known) !== owner.graphql) {
    await host.syncManager.add(name, collectionOf(args.driveId), {
      type: "gql",
      parameters: { url: owner.graphql },
    });
  }
  await saveReplica(await sharing(), {
    driveId: args.driveId,
    ownerUrl: owner.origin,
    membershipId: args.membershipId ?? null,
    createdAt: ctx.now(),
  });
  return true;
}

/**
 * Removes the remote, its record and the replicated drive. A drive without a
 * record is one this Switchboard owns, so nothing is deleted for it.
 */
export async function detachReplica(
  ctx: AdminContext,
  host: SubgraphHost,
  args: { driveId: string },
): Promise<boolean> {
  requireLocalAccount(ctx);
  const db = await sharing();
  const recorded = (await listReplicas(db)).some(
    (replica) => replica.driveId === args.driveId,
  );
  const name = remoteName(args.driveId);
  if (remoteOf(host, name)) await host.syncManager.remove(name);
  if (!recorded) return false;
  // The remote is gone, so the deletion stays on this device.
  try {
    const deleted = await ctx.clients.write.deleteDocument(
      args.driveId,
      "cascade" as never,
    );
    await deleted.readable;
  } catch (error) {
    if (!/not found|deleted/i.test(String(error))) throw error;
  }
  await deleteReplica(db, args.driveId);
  return true;
}
