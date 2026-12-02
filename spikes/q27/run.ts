// Spike Q27: on a replica Switchboard, does a read-only index processor build
// the same rows as on the owner, and does an app-key check keep the
// authoritative processors from dispatching there?
// Run: pnpm spike:q27   (see README.md)
import { DriveCollectionId } from "@powerhousedao/reactor";
import { initializeAuth } from "document-model";
import { join } from "node:path";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import {
  freshDataDir,
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import {
  switchboardSyncManager,
  type ClientPeer,
} from "../../tests/harness/two-reactors/index.js";
import {
  enforcedAuth,
  grantWrite,
  powerhouseVersion,
  SPIKE_MODEL,
} from "../q02/enforced.js";
import { firstMessage, writeReport } from "../q03/lib.js";
import { Spike } from "../q18/model/index.js";
import {
  connectTo,
  counterOf,
  countsOf,
  createSpikeDocument,
  errorText,
  OriginGate,
  policyFor,
  pullUntil,
  run,
  signedOperations,
  until,
} from "../q26/lib.js";
import {
  removeDir,
  startCustomSwitchboard,
  type CustomSwitchboard,
} from "../q26/replica.js";
import {
  ANSWER_LABEL,
  indexDb,
  logOf,
  TRIGGER_PREFIX,
  type SwitchboardLog,
} from "./processor.js";

const PROCESSOR = join(REPO_ROOT, "spikes/q27/processor.ts");
const PACKAGE = { documentModels: SPIKE_MODEL, processors: PROCESSOR };

type Variant = { name: string; defaultProtection: boolean };
const VARIANTS: Variant[] = [
  { name: "settings of 14 §3", defaultProtection: true },
  {
    name: "variant: defaultProtection off on the owner",
    defaultProtection: false,
  },
];

const report: Record<string, unknown> = {
  question: "Q27",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
  runs: [] as unknown[],
};

async function rowsOf(hostKey: string) {
  const db = indexDb(hostKey);
  if (!db) {
    return null;
  }
  return db
    .selectFrom("documents")
    .selectAll()
    .orderBy("document_id")
    .execute();
}

function summaryOf(log: SwitchboardLog, documents: Record<string, string>) {
  const name = (id: string) =>
    Object.entries(documents).find(([, value]) => value === id)?.[0] ?? id;
  return {
    indexInstances: log.indexInstances.length,
    operationsReceived: Object.fromEntries(
      Object.entries(log.received).map(([id, count]) => [name(id), count]),
    ),
    distinctOperationIdsReceived: Object.fromEntries(
      Object.entries(log.receivedIds).map(([id, ids]) => [
        name(id),
        new Set(ids).size,
      ]),
    ),
    redeliveredAtNewIndex: log.redeliveredAtNewIndex,
    claimed: log.claimed,
    alreadyClaimed: log.alreadyClaimed,
    staleSkipped: log.stale,
    botDecisions: log.decisions.map((decision) => ({
      document: name(decision.documentId),
      owns: decision.owns,
      dispatched: decision.dispatched,
      status: decision.status,
      error: decision.error,
    })),
    errors: log.errors,
  };
}

async function runVariant(variant: Variant) {
  const result: Record<string, unknown> = { variant: variant.name };
  const renown = await RenownDouble.start();
  const operator = await renown.identity("q27-operator");
  const alice = await renown.identity("q27-alice");
  const gate = new OriginGate();
  const started: { stop(): Promise<void> }[] = [];
  const replicaDir = freshDataDir("q27-replica");
  try {
    const owner: TestSwitchboard = await startTestSwitchboard({
      renown,
      signInAs: "q27-owner-bot",
      package: PACKAGE,
      auth: {
        ...enforcedAuth(operator),
        defaultProtection: variant.defaultProtection,
      },
    });
    started.push(owner);
    const ownerKey = owner.identity.appKey;
    const policy = policyFor({
      alice: alice.address,
      bot: owner.identity.address ?? "",
    });

    // A document created on the owner, by its bot.
    const drive = await owner.client.write.drives.create({
      global: { name: "q27" },
      slug: "q27",
    });
    await drive.readable;
    const driveId = drive.documentId;
    await run(owner.client, driveId, [
      initializeAuth({ version: 1, grants: policy }),
    ]);
    const docA = await createSpikeDocument(
      owner.client,
      driveId,
      "owner-created",
    );
    await run(owner.client, docA, [
      initializeAuth({ version: 1, grants: policy }),
    ]);
    await run(owner.client, docA, [
      Spike.actions.setText({
        text: ownerKey,
        baseRevision: "r0",
        revision: "r1",
      }),
      Spike.actions.increment({ by: 1 }),
      Spike.actions.addItem({ id: "a1", label: `${TRIGGER_PREFIX}a1` }),
    ]);
    await grantWrite(owner, operator, driveId, alice.address);

    const replica: CustomSwitchboard = await startCustomSwitchboard({
      renown,
      dataDir: replicaDir,
      delegateTo: "q27-alice",
      documentModels: [Spike],
      package: PACKAGE,
      auth: {
        ...enforcedAuth(alice),
        defaultProtection: variant.defaultProtection,
      },
    });
    started.push(replica);
    const replicaKey = replica.appKey;
    await switchboardSyncManager(replica as unknown as TestSwitchboard).add(
      "q27-replica",
      DriveCollectionId.forDrive(driveId),
      { type: "gql", parameters: { url: owner.graphqlUrl } },
    );
    const connect: ClientPeer = await connectTo({
      name: "alice-connect",
      identity: alice,
      renown,
      graphqlUrl: replica.graphqlUrl,
    });
    started.push(connect);
    await connect.attachDrive(driveId);
    await pullUntil(connect, () => counterOf(connect.client, docA), 30_000);

    // A document created by Alice's Connect, through the replica.
    const docB = await createSpikeDocument(
      connect.client,
      driveId,
      "client-created",
    );
    await run(connect.client, docB, [
      initializeAuth({ version: 1, grants: policy }),
    ]);
    await run(connect.client, docB, [
      Spike.actions.setText({
        text: ownerKey,
        baseRevision: "r0",
        revision: "r1",
      }),
      Spike.actions.increment({ by: 2 }),
      Spike.actions.addItem({ id: "b1", label: `${TRIGGER_PREFIX}b1` }),
    ]);

    // A merge that reorders operations on both sides: the replica is cut
    // off from the owner while Alice and the bot edit the same document.
    gate.block(owner.url);
    await run(connect.client, docA, [
      Spike.actions.increment({ by: 10 }),
      Spike.actions.addItem({ id: "a2", label: `${TRIGGER_PREFIX}a2` }),
    ]);
    await until(
      async () => (await counterOf(replica.client, docA)) === 11,
      10_000,
    );
    await run(owner.client, docA, [Spike.actions.increment({ by: 100 })]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await run(connect.client, docA, [Spike.actions.increment({ by: 1000 })]);
    await until(
      async () => (await counterOf(replica.client, docA)) === 1011,
      10_000,
    );
    gate.unblock(owner.url);

    const documents = {
      drive: driveId,
      ownerCreated: docA,
      clientCreated: docB,
    };
    const settled = await until(async () => {
      for (const id of [docA, docB]) {
        const a = await counterOf(owner.client, id);
        const b = await counterOf(replica.client, id);
        if (a === null || a !== b) {
          return null;
        }
      }
      const answered = async (client: typeof owner.client, id: string) => {
        const document = await client.read.get(id).catch(() => undefined);
        const items =
          (document?.state as { global?: { items?: { label: string }[] } })
            ?.global?.items ?? [];
        return items.filter((item) => item.label === ANSWER_LABEL).length;
      };
      return (await answered(replica.client, docA)) >= 2 ? true : null;
    }, 30_000);
    await new Promise((resolve) => setTimeout(resolve, 4000));
    await pullUntil(connect, async () => false, 2000);

    const reorders = async (client: typeof owner.client, id: string) =>
      (await signedOperations(client, id, ["global"])).filter(
        (operation) => operation.skip > 0,
      ).length;
    const ownerRows = await rowsOf(ownerKey);
    const replicaRows = await rowsOf(replicaKey);
    const expectedRows = async (client: typeof owner.client) => {
      const rows: {
        document_id: string;
        counter: number;
        items: string;
        text: string;
      }[] = [];
      for (const id of [docA, docB].sort()) {
        const document = await client.read.get(id).catch(() => undefined);
        const state = (
          document?.state as {
            global?: {
              counter: number;
              items: { id: string; label: string }[];
              text: string;
            };
          }
        )?.global;
        if (!state) {
          continue;
        }
        rows.push({
          document_id: id,
          counter: state.counter,
          items: state.items
            .map((item) => `${item.id}=${item.label}`)
            .join("|"),
          text: state.text,
        });
      }
      return rows.sort((a, b) => (a.document_id < b.document_id ? -1 : 1));
    };
    const matchesDocuments = async (
      rows: typeof ownerRows,
      client: typeof owner.client,
    ) =>
      JSON.stringify(
        rows?.map(({ document_id, counter, items, text }) => ({
          document_id,
          counter,
          items,
          text,
        })) ?? null,
      ) === JSON.stringify(await expectedRows(client));
    const withoutHead = (rows: typeof ownerRows) =>
      JSON.stringify(
        rows?.map(({ head_index: _head, ...rest }) => rest) ?? null,
      );
    result.keys = { owner: ownerKey, replica: replicaKey };
    result.settledWithin30s = settled !== null;
    result.documents = {
      ownerCreated: {
        owner: await countsOf(owner.client, docA),
        replica: await countsOf(replica.client, docA),
        counter: {
          owner: await counterOf(owner.client, docA),
          replica: await counterOf(replica.client, docA),
        },
        globalOperationsWithSkip: {
          owner: await reorders(owner.client, docA),
          replica: await reorders(replica.client, docA),
        },
      },
      clientCreated: {
        owner: await countsOf(owner.client, docB),
        replica: await countsOf(replica.client, docB),
        counter: {
          owner: await counterOf(owner.client, docB),
          replica: await counterOf(replica.client, docB),
        },
      },
    };
    const replicaLetters = (
      await switchboardSyncManager(replica as unknown as TestSwitchboard)
        .listDeadLetters("q27-replica", undefined, 20)
        .catch(() => ({ results: [] }))
    ).results.map((letter) => ({
      document:
        letter.documentId === docB
          ? "clientCreated"
          : letter.documentId === docA
            ? "ownerCreated"
            : letter.documentId === driveId
              ? "drive"
              : letter.documentId,
      errorType: String(letter.errorType),
      errorMessage: firstMessage(letter.errorMessage),
    }));
    result.replicaDeadLetters = replicaLetters;
    result.processors = {
      owner: summaryOf(logOf(ownerKey), documents),
      replica: summaryOf(logOf(replicaKey), documents),
      hostKeysSeen: Object.keys(
        (globalThis as unknown as Record<string, { logs: object }>)
          .__ticketLandiaQ27?.logs ?? {},
      ),
    };
    result.indexRows = {
      owner: ownerRows,
      replica: replicaRows,
      ownerRowsMatchOwnerDocuments: await matchesDocuments(
        ownerRows,
        owner.client,
      ),
      replicaRowsMatchReplicaDocuments: await matchesDocuments(
        replicaRows,
        replica.client,
      ),
      equalRowForRow: JSON.stringify(ownerRows) === JSON.stringify(replicaRows),
      equalIgnoringHeadIndex:
        withoutHead(ownerRows) === withoutHead(replicaRows),
    };
  } catch (error) {
    result.error =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
  } finally {
    gate.restore();
    for (const thing of started.reverse()) {
      await thing.stop().catch((error: unknown) => {
        console.error("stop failed:", errorText(error));
      });
    }
    removeDir(replicaDir);
    await renown.stop();
  }
  return result;
}

for (const variant of VARIANTS) {
  (report.runs as unknown[]).push(await runVariant(variant));
}

console.log(writeReport("spikes/q27/last-run.json", report));
process.exit(
  (report.runs as { error?: string }[]).some((run) => run.error) ? 1 : 0,
);
