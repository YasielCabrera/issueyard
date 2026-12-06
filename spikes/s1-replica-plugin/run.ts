// Spike S1: can a host plugin supply the reactor that lets a desktop
// Switchboard replicate a hosted owner's drive (plan of chunk 6, SP)?
// Run: node --import ./tests/harness/register-native-ts.mjs spikes/s1-replica-plugin/run.ts
// Criterion 3 (the whole desktop suite with the plugin always on) runs in
// Docker; see README.md.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Ticket } from "../../document-models/ticket/index.js";
import { REPO_ROOT } from "../../tests/harness/switchboard/index.js";
import { powerhouseVersion } from "../q02/enforced.js";
import {
  addRemote,
  countsFor,
  listRows,
  remotesOf,
  seed,
  signedBy,
  startOwner,
  startReplica,
  until,
  type Replica,
} from "./lib.js";

const report: Record<string, unknown> = {
  spike: "S1",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
};
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  (report.checks ??= {} as Record<string, unknown>) as Record<string, unknown>;
  (report.checks as Record<string, unknown>)[name] = { ok, detail };
  if (!ok) failures.push(name);
}
const seconds = (from: number) =>
  Number(((Date.now() - from) / 1000).toFixed(1));

const owner = await startOwner();
let replica: Replica | undefined;
try {
  const alice = await owner.identity("alice");
  const { workspace, projectId, ids } = await seed(owner, alice, 3);
  const ownerRows = await until(
    () => listRows(owner.switchboard, alice, workspace.workspaceId),
    (rows) => rows.filter((row) => row.key).length === 3,
    20_000,
  );
  check(
    "owner numbered its tickets",
    ownerRows.filter((row) => row.key).length === 3,
    ownerRows.map((row) => row.key),
  );

  // Criterion 1: replication with full history, and the remote survives a restart.
  const startedAt = Date.now();
  replica = await startReplica(owner);
  const dataDir = replica.dataDir;
  const replicaKey = replica.identity.appKey;
  report.replicaStartSeconds = seconds(startedAt);
  const attachedAt = Date.now();
  await addRemote(replica, owner, workspace.driveId);
  const sameHistory = async (side: Replica) =>
    JSON.stringify(await countsFor(side, ids)) ===
      JSON.stringify(await countsFor(owner.switchboard, ids)) &&
    !Object.values(await countsFor(side, ids)).includes(null);
  let current = replica;
  const replicated = await until(
    async () => (await sameHistory(current)) || undefined,
    (done) => done === true,
    60_000,
  );
  report.replicationSeconds = seconds(attachedAt);
  check(
    "1a the replica holds every document with the owner's counts",
    replicated === true,
    {
      owner: await countsFor(owner.switchboard, ids),
      replica: await countsFor(replica, ids),
    },
  );
  check(
    "1b the remote runs on an active gql channel, which a stock Switchboard's polling channel is not",
    (await remotesOf(replica)).some(
      (r) => r.channelClass === "GqlRequestChannel",
    ),
    await remotesOf(replica),
  );

  const restartedAt = Date.now();
  await replica.stop();
  const fourth = await owner.createTicket(workspace, projectId, "ticket 4");
  ids["ticket-4"] = fourth;
  replica = await startReplica(owner, { dataDir });
  current = replica;
  report.replicaRestartSeconds = seconds(restartedAt);
  check(
    "1c the key is the same after the restart",
    replica.identity.appKey === replicaKey,
  );
  check(
    "1d the remote is listed after the restart without adding it again",
    (await remotesOf(replica)).some(
      (r) =>
        r.name === `owner-${workspace.driveId}` &&
        r.channelClass === "GqlRequestChannel",
    ),
    await remotesOf(replica),
  );
  const caughtUp = await until(
    async () => (await sameHistory(current)) || undefined,
    (done) => done === true,
    60_000,
  );
  check(
    "1e the ticket the owner made while the replica was down arrives after the restart",
    caughtUp === true,
    {
      owner: await countsFor(owner.switchboard, ids),
      replica: await countsFor(replica, ids),
    },
  );
  report.catchUpSeconds = seconds(restartedAt);

  // Criterion 2: the project's processors run on the plugin's reactor.
  const replicaRows = await until(
    () => listRows(current, alice, workspace.workspaceId),
    (rows) => rows.filter((row) => row.key).length === 4,
    60_000,
  );
  check(
    "2a ticket-index fills on the replica: its list shows the owner's keys",
    replicaRows.filter((row) => row.key).length === 4,
    {
      owner: (await listRows(owner.switchboard, alice, workspace.workspaceId))
        .map((r) => r.key ?? "")
        .sort((a, b) => a.localeCompare(b)),
      replica: replicaRows
        .map((r) => r.key ?? "")
        .sort((a, b) => a.localeCompare(b)),
    },
  );
  // A day's work on the owner: new tickets, edits. The replica's allocator
  // and automation must not add an operation of their own.
  for (let n = 5; n <= 7; n += 1) {
    ids[`ticket-${n}`] = await owner.createTicket(
      workspace,
      projectId,
      `ticket ${n}`,
    );
  }
  const edit = await owner.switchboard.client.write.execute(
    ids["ticket-1"] ?? "",
    "main",
    [
      Ticket.actions.setTitle({
        title: "renamed on the owner",
        at: new Date().toISOString(),
      }),
    ],
  );
  await edit.readable;
  const later = await until(
    () => listRows(current, alice, workspace.workspaceId),
    (rows) =>
      rows.filter((row) => row.key).length === 7 &&
      rows.some((row) => row.title === "renamed on the owner"),
    60_000,
  );
  check(
    "2b the replica's index follows the owner's later work",
    later.filter((row) => row.key).length === 7,
    later.map((r) => `${r.key}:${r.title}`),
  );
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  const dispatched = await signedBy(current, replicaKey, ids);
  const ownerBot = await signedBy(
    owner.switchboard,
    owner.switchboard.identity.appKey,
    ids,
  );
  check(
    "2c authoritative jobs dispatch 0 operations on the replica",
    dispatched === 0,
    {
      operationsSignedByReplicaKey: dispatched,
      operationsSignedByOwnerBotOnOwner: ownerBot,
    },
  );
} catch (error) {
  failures.push(
    `threw: ${error instanceof Error ? error.stack : String(error)}`,
  );
} finally {
  await replica?.stop().catch(() => undefined);
  await owner.stop().catch(() => undefined);
}

report.skippedBuiltInWiring = [
  "worker pool and projection worker (server-B4yaG3ob.mjs:1911, :1928): ignored for a caller reactor, as for the stock path with them off",
  "createSignaturePolicy (stock: createSignaturePolicyFor(config.protocol.createSignaturePolicy)): not passed",
  "reactor-drive node view, drive write strategy and ReactorDriveClient (:2092-2113): not built, so no `driveNodes` reach the API",
  "NodeProcessor read model factory (:2065): not registered",
  "keyframes, catch-up priority, processor timing, memory telemetry, event bus options (:2010-2020): defaults",
  "permissions backfill and store locks (:2120+, resolvePgliteStorageDirs: reactorPgliteDir is null for a caller reactor): not run",
  "privacy signer fallback (:2410): options.privacy.signer only",
];
report.failures = failures;
report.passed = failures.length === 0;
const text = JSON.stringify(report, null, 2);
writeFileSync(
  join(REPO_ROOT, "spikes/s1-replica-plugin/last-run.json"),
  `${text}\n`,
);
console.log(text);
process.exit(failures.length === 0 ? 0 : 1);
