// Spike Q3: is there an API that admits one address to one drive with READ or
// WRITE, does a READ-only address sync the drive, and can a document be
// protected so a grant is needed at all?
// Run: pnpm spike:q03   (see README.md)
import type { IReactorClient } from "@powerhousedao/reactor";
import { initializeAuth } from "@powerhousedao/shared/document-model";
import { join } from "node:path";
import {
  RenownDouble,
  type TestIdentity,
} from "../../tests/harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import {
  startClientPeer,
  type ClientPeer,
} from "../../tests/harness/two-reactors/index.js";
import { Spike } from "../q18/model/index.js";
import {
  createViaSync,
  enforcedAuth,
  globalOperationCount,
  firstMessage,
  graphql,
  outcome,
  POWERHOUSE_VERSION,
  pullAndReport,
  storedOperations,
  waitFor,
  writeReport,
} from "./lib.js";

const MODEL = join(REPO_ROOT, "spikes/q18/model/index.ts");

async function counterOf(client: IReactorClient, documentId: string) {
  const document = await client.read.get(documentId);
  return Spike.utils.isDocumentOfType(document)
    ? document.state.global.counter
    : null;
}

process.on("unhandledRejection", (reason) => {
  console.error(
    "unhandled rejection:",
    reason instanceof Error ? reason.message : reason,
  );
});

const renown = await RenownDouble.start();
const operator = await renown.identity("q3-operator", "user");
const carol = await renown.identity("q3-carol", "user"); // READ on drive A
const dave = await renown.identity("q3-dave", "user"); // WRITE on drive A
const eve = await renown.identity("q3-eve", "user"); // no grant
const frank = await renown.identity("q3-frank", "user"); // admitted in-process
const auth = enforcedAuth([operator.address]);
const switchboard = await startTestSwitchboard({
  renown,
  signInAs: "q3-bot",
  auth,
  package: { documentModels: MODEL },
});
const gql = (
  query: string,
  variables: Record<string, unknown>,
  caller?: TestIdentity,
) => graphql(switchboard.graphqlUrl, query, variables, caller);

const READ_DOCUMENT = `query ($id: String!) { document(idOrSlug: $id) { document { id name } } }`;
const GRANT = `mutation ($id: String!, $user: String!, $level: DocumentPermissionLevel!) {
  grantDocumentPermission(documentIdOrSlug: $id, userAddress: $user, permission: $level) { documentId userAddress permission grantedBy }
}`;
const PROTECT = `mutation ($id: String!, $on: Boolean!) {
  setDocumentProtection(documentIdOrSlug: $id, protected: $on) { documentId protected ownerAddress }
}`;
const PROTECTION = `query ($id: String!) { documentProtection(documentIdOrSlug: $id) { documentId protected ownerAddress } }`;
const ACCESS = `query ($id: String!) { documentAccess(documentIdOrSlug: $id) { permissions { userAddress permission grantedBy } } }`;

const peers: ClientPeer[] = [];
const peerFor = async (identity: TestIdentity) => {
  const peer = await startClientPeer({
    name: identity.name,
    identity,
    renown,
    switchboard,
    documentModels: [Spike],
  });
  peers.push(peer);
  return peer;
};
const attach = async (peer: ClientPeer, driveId: string) => {
  try {
    return { remote: await peer.attachDrive(driveId), error: null };
  } catch (error) {
    return {
      remote: `${peer.name}-${driveId}`,
      error: firstMessage(error),
    };
  }
};

try {
  // Two workspace drives, each with one document, created by the Switchboard.
  const makeDrive = async (slug: string) => {
    const drive = await switchboard.client.write.drives.create({
      global: { name: slug },
      slug,
    });
    await drive.readable;
    const file = await switchboard.client.write.drives.addFile(
      drive.documentId,
      await switchboard.client.read.newDocument(Spike.documentModel.global.id, {
        name: `${slug}-doc`,
      }),
    );
    await file.readable;
    const bump = await switchboard.client.write.execute(
      file.documentId,
      "main",
      [Spike.actions.increment({ by: 1 })],
    );
    await bump.readable;
    return { driveId: drive.documentId, docId: file.documentId };
  };
  const A = await makeDrive("q3-a");
  const B = await makeDrive("q3-b");
  const revisionOf = (id: string) =>
    globalOperationCount(switchboard.client, id);

  // A second document in A, and drive A itself, get an in-document policy
  // that grants the members read (and Dave execute). The Switchboard created
  // both, so it is the creator that may initialize their policies.
  const policed = await switchboard.client.write.drives.addFile(
    A.driveId,
    await switchboard.client.read.newDocument(Spike.documentModel.global.id, {
      name: "q3-a-policed",
    }),
  );
  await policed.readable;
  const policedId = policed.documentId;
  await (
    await switchboard.client.write.execute(policedId, "main", [
      Spike.actions.increment({ by: 1 }),
    ])
  ).readable;
  const grant = (id: string, address: string, can: "read" | "execute") => ({
    id,
    description: `${id}`,
    effect: "allow" as const,
    principal: { address },
    capability: { can },
  });
  const memberPolicy = [
    grant("carol-reads", carol.address, "read"),
    grant("dave-reads", dave.address, "read"),
    grant("dave-executes", dave.address, "execute"),
    grant("bot-reads", switchboard.identity.address ?? "", "read"),
    grant("bot-executes", switchboard.identity.address ?? "", "execute"),
  ];
  const policies: Record<string, unknown> = {};
  for (const id of [policedId, A.driveId]) {
    const write = await switchboard.client.write.execute(id, "main", [
      initializeAuth({ version: 1, grants: memberPolicy }),
    ]);
    const { job } = await write.readable;
    policies[id === policedId ? "policedDocumentInA" : "driveA"] =
      job.result?.actions ?? job.status;
  }

  // 1. The grant API: the auth subgraph, called by an address in ADMINS.
  const grants = {
    carolReadOnA: outcome(
      await gql(
        GRANT,
        { id: A.driveId, user: carol.address, level: "READ" },
        operator,
      ),
    ),
    daveWriteOnA: outcome(
      await gql(
        GRANT,
        { id: A.driveId, user: dave.address, level: "WRITE" },
        operator,
      ),
    ),
    daveGrantsEveOnA: outcome(
      await gql(
        GRANT,
        { id: A.driveId, user: eve.address, level: "READ" },
        dave,
      ),
    ),
    anonymousGrantsEveOnA: outcome(
      await gql(GRANT, { id: A.driveId, user: eve.address, level: "READ" }),
    ),
    accessOfAAsOperator: await gql(ACCESS, { id: A.driveId }, operator),
    accessOfAAsCarol: outcome(await gql(ACCESS, { id: A.driveId }, carol)),
  };

  // 1b. The same grant from server code, as a createWorkspace mutation would.
  const api = (
    switchboard.handle as unknown as {
      api?: {
        documentPermissionService?: {
          grantPermission(
            documentId: string,
            address: string,
            level: string,
            grantedBy: string,
          ): Promise<unknown>;
        };
      };
    }
  ).api;
  const service = api?.documentPermissionService;
  const inProcessGrant = service
    ? await service
        .grantPermission(B.driveId, frank.address, "WRITE", "switchboard")
        .then(() => "granted")
        .catch((error: unknown) => `failed: ${String(error)}`)
    : "no documentPermissionService on the Switchboard's API object";

  // 2. Reads through GraphQL, per caller and document.
  const callers: [string, TestIdentity | undefined][] = [
    ["anonymous", undefined],
    ["operator (ADMINS)", operator],
    ["carol (READ on A)", carol],
    ["dave (WRITE on A)", dave],
    ["eve (no grant)", eve],
    ["frank (WRITE on B, in-process grant)", frank],
  ];
  const targets: [string, string][] = [
    ["drive A", A.driveId],
    ["document in A", A.docId],
    ["drive B", B.driveId],
    ["document in B", B.docId],
  ];
  const reads: Record<string, Record<string, string>> = {};
  for (const [label, caller] of callers) {
    reads[label] = {};
    for (const [target, id] of targets) {
      reads[label][target] = outcome(await gql(READ_DOCUMENT, { id }, caller));
    }
  }

  // 3. Sync from a second reactor, per member.
  const sync: Record<string, unknown> = {};
  const want = async (ids: string[]) =>
    Object.fromEntries(
      await Promise.all(ids.map(async (id) => [id, await revisionOf(id)])),
    ) as Record<string, number>;

  const carolExpectedA = await revisionOf(policedId);
  const carolPeer = await peerFor(carol);
  const carolA = await attach(carolPeer, A.driveId);
  sync.carolPullsA = {
    attach: carolA.error ?? "added",
    ...(await pullAndReport(
      carolPeer,
      carolA.remote,
      await want([A.driveId, A.docId, policedId]),
    )),
  };
  const carolB = await attach(carolPeer, B.driveId);
  sync.carolPullsB = {
    attach: carolB.error ?? "added",
    ...(await pullAndReport(
      carolPeer,
      carolB.remote,
      await want([B.driveId, B.docId]),
    )),
  };

  const davePeer = await peerFor(dave);
  const daveA = await attach(davePeer, A.driveId);
  sync.davePullsA = {
    attach: daveA.error ?? "added",
    ...(await pullAndReport(
      davePeer,
      daveA.remote,
      await want([A.driveId, A.docId, policedId]),
    )),
  };

  const evePeer = await peerFor(eve);
  const eveA = await attach(evePeer, A.driveId);
  sync.evePullsA = {
    attach: eveA.error ?? "added",
    ...(await pullAndReport(
      evePeer,
      eveA.remote,
      await want([A.driveId, A.docId]),
      5000,
    )),
  };

  // 4. Pushes: a READ-only member and a WRITE member each change the policed
  // document in A, which both may read and Dave may execute.
  const pushes: Record<string, unknown> = {};
  for (const [label, peer, by, target] of [
    ["carol (READ) on the unpoliced document", carolPeer, 10, A.docId],
    ["carol (READ)", carolPeer, 100, policedId],
    ["dave (WRITE)", davePeer, 1000, policedId],
  ] as const) {
    let localError: string | null = null;
    try {
      const write = await peer.client.write.execute(target, "main", [
        Spike.actions.increment({ by }),
      ]);
      await write.readable;
    } catch (error) {
      localError = error instanceof Error ? error.message : String(error);
    }
    const stored = await waitFor(async () => {
      const ops = await storedOperations(switchboard.client, target);
      return ops.find(
        (op) =>
          op.type === "INCREMENT" && (op.input as { by: number }).by === by,
      );
    }, 8000);
    const view = await pullAndReport(
      peer,
      `${peer.name}-${A.driveId}`,
      {},
      1000,
    );
    pushes[label] = {
      localError,
      storedOnSwitchboard: stored ?? null,
      peerDeadLetters: view.deadLetters.filter(
        (letter) => letter.documentId === target,
      ),
      peerSyncStatus: peer.syncManager.getSyncStatus(target),
    };
  }

  // 4a. After the refusal, does the READ-only member still receive Dave's change?
  const carolAfterRefusal = await pullAndReport(carolPeer, carolA.remote, {
    [policedId]: await revisionOf(policedId),
  });
  const carolOps = await storedOperations(carolPeer.client, policedId);
  pushes.carolAfterRefusal = {
    ...carolAfterRefusal,
    hasDavesIncrement: carolOps.some(
      (op) =>
        op.type === "INCREMENT" && (op.input as { by: number }).by === 1000,
    ),
    keepsHerRefusedIncrement: carolOps.some(
      (op) =>
        op.type === "INCREMENT" && (op.input as { by: number }).by === 100,
    ),
    counterOnCarol: await counterOf(carolPeer.client, policedId),
    counterOnSwitchboard: await counterOf(switchboard.client, policedId),
  };

  // 4b. A WRITE member's Connect creates a new document in drive A.
  const daveCreates = await createViaSync(
    davePeer,
    daveA.remote,
    A.driveId,
    switchboard.client,
    Spike.documentModel.global.id,
    "created-by-dave",
  );

  // 5. Protection: what makes a grant necessary.
  const protection: Record<string, unknown> = {
    driveBDefault: (await gql(PROTECTION, { id: B.driveId }, operator)).data,
    documentInBDefault: (await gql(PROTECTION, { id: B.docId }, operator)).data,
  };
  protection.unprotectDriveB = outcome(
    await gql(PROTECT, { id: B.driveId, on: false }, operator),
  );
  protection.eveReadsDriveBUnprotected = outcome(
    await gql(READ_DOCUMENT, { id: B.driveId }, eve),
  );
  protection.eveReadsDocumentInUnprotectedB = outcome(
    await gql(READ_DOCUMENT, { id: B.docId }, eve),
  );
  protection.reprotectDriveB = outcome(
    await gql(PROTECT, { id: B.driveId, on: true }, operator),
  );
  protection.eveReadsDriveBReprotected = outcome(
    await gql(READ_DOCUMENT, { id: B.driveId }, eve),
  );
  protection.grantEveReadOnDocumentInBOnly = outcome(
    await gql(
      GRANT,
      { id: B.docId, user: eve.address, level: "READ" },
      operator,
    ),
  );
  protection.eveReadsDocumentInB = outcome(
    await gql(READ_DOCUMENT, { id: B.docId }, eve),
  );
  protection.eveReadsDriveBStill = outcome(
    await gql(READ_DOCUMENT, { id: B.driveId }, eve),
  );
  protection.protectDocumentInAExplicitly = outcome(
    await gql(PROTECT, { id: A.docId, on: true }, operator),
  );
  protection.carolReadsProtectedDocumentInA = outcome(
    await gql(READ_DOCUMENT, { id: A.docId }, carol),
  );
  protection.unprotectedChildOfProtectedDrive = outcome(
    await gql(PROTECT, { id: A.docId, on: false }, operator),
  );
  protection.eveReadsUnprotectedChildOfProtectedA = outcome(
    await gql(READ_DOCUMENT, { id: A.docId }, eve),
  );

  const yes = (line: unknown) =>
    typeof line === "string" && line.startsWith("allowed");
  const carolPull = sync.carolPullsA as {
    globalOperations: Record<string, number | null>;
  };
  const carolPullB = sync.carolPullsB as {
    globalOperations: Record<string, number | null>;
  };
  const evePull = sync.evePullsA as {
    globalOperations: Record<string, number | null>;
  };
  const carolPush = pushes["carol (READ)"] as { storedOnSwitchboard: unknown };
  const carolTablePush = pushes["carol (READ) on the unpoliced document"] as {
    storedOnSwitchboard: unknown;
  };
  const davePush = pushes["dave (WRITE)"] as { storedOnSwitchboard: unknown };
  const verdict = {
    grantApiExists: yes(grants.carolReadOnA) && yes(grants.daveWriteOnA),
    nonAdminCannotGrant: !yes(grants.daveGrantsEveOnA),
    inProcessGrantWorks: inProcessGrant === "granted",
    readOnlyMemberReadsDriveAOverGraphql: yes(
      reads["carol (READ on A)"]["drive A"],
    ),
    readOnlyMemberRefusedDriveBOverGraphql: !yes(
      reads["carol (READ on A)"]["drive B"],
    ),
    ungrantedRefusedOverGraphql: !yes(reads["eve (no grant)"]["drive A"]),
    anonymousRefused: !yes(reads.anonymous["drive A"]),
    readOnlyMemberSyncsPolicedDocument:
      carolPull.globalOperations[policedId] === carolExpectedA,
    unpolicedDocumentContentWithheldFromMembers:
      carolPull.globalOperations[A.docId] === 0 &&
      (sync.davePullsA as { globalOperations: Record<string, number | null> })
        .globalOperations[A.docId] === 0,
    readOnlyMemberSyncRefusedDriveB:
      carolPullB.globalOperations[B.docId] === null,
    ungrantedSyncRefused: evePull.globalOperations[A.docId] === null,
    readOnlyPushStored:
      carolPush.storedOnSwitchboard !== null ||
      carolTablePush.storedOnSwitchboard !== null,
    writePushStored: davePush.storedOnSwitchboard !== null,
    switchboardRefusesReadOnlyPush: carolTablePush.storedOnSwitchboard === null,
    syncNeedsWriteToPull:
      carolPull.globalOperations[policedId] !== carolExpectedA,
    writeMemberCreatesDocumentThroughSync: daveCreates.storedOnSwitchboard,
    readOnlyMemberStillReceivesAfterRefusal: (
      pushes.carolAfterRefusal as { hasDavesIncrement: boolean }
    ).hasDavesIncrement,
  };

  // Variant, not the tested settings: the same with defaultProtection off and
  // the drive protected explicitly, to show what the creation refusal hangs on.
  const variant = await withoutDefaultProtection();

  const report = {
    question: "Q3",
    verdict,
    powerhouse: POWERHOUSE_VERSION,
    switchboardAuth: auth,
    featureFlags:
      "documentDecisions, authEnforcement, authGroups, authConditions all on, Switchboard and peers",
    identities: Object.fromEntries(
      [operator, carol, dave, eve, frank].map((identity) => [
        identity.name,
        identity.address,
      ]),
    ),
    switchboardSignedInAs: switchboard.identity,
    drives: { A: { ...A, policedDocId: policedId }, B },
    policies,
    switchboardGlobalOperations: {
      driveA: await revisionOf(A.driveId),
      documentInA: await revisionOf(A.docId),
      policedDocumentInA: await revisionOf(policedId),
    },
    grants,
    inProcessGrant,
    reads,
    sync,
    pushes,
    daveCreates,
    protection,
    variantWithoutDefaultProtection: variant,
  };
  console.log(writeReport("spikes/q03/last-run.json", report));
} finally {
  for (const peer of peers) {
    await peer.stop().catch(() => undefined);
  }
  await switchboard.stop();
  await renown.stop();
}
// PGlite and the HTTP agents keep handles open after shutdown; the run is over.
process.exit(0);

async function withoutDefaultProtection() {
  const variantAuth = { ...auth, defaultProtection: false };
  const sb = await startTestSwitchboard({
    renown,
    signInAs: "q3-bot",
    auth: variantAuth,
    package: { documentModels: MODEL },
  });
  const peer = await startClientPeer({
    name: "dave-variant",
    identity: dave,
    renown,
    switchboard: sb,
    documentModels: [Spike],
  });
  const call = (
    query: string,
    variables: Record<string, unknown>,
    caller?: TestIdentity,
  ) => graphql(sb.graphqlUrl, query, variables, caller);
  try {
    const drive = await sb.client.write.drives.create({
      global: { name: "v" },
      slug: "v",
    });
    await drive.readable;
    const driveId = drive.documentId;
    const protect = outcome(
      await call(PROTECT, { id: driveId, on: true }, operator),
    );
    const grant = outcome(
      await call(
        GRANT,
        { id: driveId, user: dave.address, level: "WRITE" },
        operator,
      ),
    );
    const existing = await sb.client.write.drives.addFile(
      driveId,
      await sb.client.read.newDocument(Spike.documentModel.global.id, {
        name: "unpoliced",
      }),
    );
    await existing.readable;
    await (
      await sb.client.write.execute(existing.documentId, "main", [
        Spike.actions.increment({ by: 1 }),
      ])
    ).readable;
    const remote = await peer.attachDrive(driveId);
    const pulled = await pullAndReport(peer, remote, {
      [driveId]: await globalOperationCount(sb.client, driveId),
      [existing.documentId]: await globalOperationCount(
        sb.client,
        existing.documentId,
      ),
    });
    const created = await createViaSync(
      peer,
      remote,
      driveId,
      sb.client,
      Spike.documentModel.global.id,
      "created-by-dave",
    );
    return {
      settings: { ...variantAuth, admins: ["the operator"] },
      protectDrive: protect,
      grantDaveWrite: grant,
      davePullsUnpolicedDocument: {
        onSwitchboard: await globalOperationCount(
          sb.client,
          existing.documentId,
        ),
        onDave: pulled.globalOperations[existing.documentId],
      },
      daveCreates: created,
      eveReadsTheNewDocument: outcome(
        await call(READ_DOCUMENT, { id: created.documentId }, eve),
      ),
      eveReadsTheDrive: outcome(
        await call(READ_DOCUMENT, { id: driveId }, eve),
      ),
      daveReadsTheNewDocument: outcome(
        await call(READ_DOCUMENT, { id: created.documentId }, dave),
      ),
    };
  } finally {
    await peer.stop().catch(() => undefined);
    await sb.stop();
  }
}
