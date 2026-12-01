// Spike Q26: can a Switchboard replicate a drive from another Switchboard at
// runtime and keep the remote across a restart; does an operation a Connect
// signed reach the owner through the replica with its signature intact; which
// identity does the replica present to an owner that runs permission tables;
// can the replica's key be delegated to the user; and can a remote added on
// the sending side fill a Switchboard that doesn't hold the drive yet?
// Run: pnpm spike:q26   (see README.md)
import { removeGrant, initializeAuth } from "document-model";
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
  gql,
  grantWrite,
  powerhouseVersion,
  SPIKE_MODEL,
  startEnforcedSwitchboard,
} from "../q02/enforced.js";
import { firstMessage, writeReport } from "../q03/lib.js";
import { Spike } from "../q18/model/index.js";
import {
  ADD_REMOTE,
  connectTo,
  counterOf,
  countsOf,
  createSpikeDocument,
  errorText,
  LIST_REMOTES,
  OriginGate,
  policyFor,
  pullUntil,
  run,
  sameSignature,
  signedOperations,
  until,
} from "./lib.js";
import {
  removeDir,
  startCustomSwitchboard,
  type CustomSwitchboard,
} from "./replica.js";

const SUBGRAPH = join(REPO_ROOT, "spikes/q26/subgraph.ts");
const PACKAGE = { documentModels: SPIKE_MODEL, subgraphs: SUBGRAPH };

const report: Record<string, unknown> = {
  question: "Q26",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
};

const renown = await RenownDouble.start();
const operator = await renown.identity("q26-operator");
const alice = await renown.identity("q26-alice");
const bob = await renown.identity("q26-bob");
const gate = new OriginGate();
const started: { stop(): Promise<void> }[] = [];
const dirs: string[] = [];

function track<T extends { stop(): Promise<void> }>(thing: T): T {
  started.push(thing);
  return thing;
}

async function stopOne(thing: { stop(): Promise<void> }) {
  await thing.stop();
  started.splice(started.indexOf(thing), 1);
}

function asSwitchboard(custom: CustomSwitchboard) {
  return { graphqlUrl: custom.graphqlUrl } as TestSwitchboard;
}

function lookupsFor(appKey: string) {
  return renown.lookups
    .filter((lookup) => lookup.appKey === appKey)
    .map(({ address, found, client }) => ({ address, found, client }));
}

function dataOf(result: { body: unknown }) {
  const body = result.body as {
    data?: Record<string, unknown> | null;
    errors?: { message: string }[];
  };
  return body.errors
    ? { errors: body.errors.map((error) => firstMessage(error.message)) }
    : body.data;
}

async function startReplica(dataDir: string, delegateTo: string) {
  return track(
    await startCustomSwitchboard({
      renown,
      dataDir,
      delegateTo,
      documentModels: [Spike],
      package: PACKAGE,
      auth: enforcedAuth(
        delegateTo === "q26-alice"
          ? alice
          : delegateTo === "q26-bob"
            ? bob
            : operator,
      ),
    }),
  );
}

try {
  // The owner: a hosted Switchboard under the settings of 14 §3, signed in as
  // its own bot wallet, with one operator in ADMINS.
  const owner = track(
    await startEnforcedSwitchboard({
      renown,
      operator,
      signInAs: "q26-owner-bot",
      package: PACKAGE,
    }),
  );
  const ownerSync = switchboardSyncManager(owner);
  const botAddress = owner.identity.address ?? "";
  const policy = policyFor({
    alice: alice.address,
    bob: bob.address,
    bot: botAddress,
  });
  const drive = await owner.client.write.drives.create({
    global: { name: "q26-workspace" },
    slug: "q26-workspace",
  });
  await drive.readable;
  const driveId = drive.documentId;
  const d1 = await createSpikeDocument(owner.client, driveId, "d1");
  const d2 = await createSpikeDocument(owner.client, driveId, "d2");
  for (const id of [driveId, d1, d2]) {
    await run(owner.client, id, [
      initializeAuth({ version: 1, grants: policy }),
    ]);
  }
  await run(owner.client, d1, [
    Spike.actions.increment({ by: 1 }),
    Spike.actions.addItem({ id: "i1", label: "from the owner" }),
  ]);
  await run(owner.client, d2, [Spike.actions.increment({ by: 2 })]);
  const grants = {
    aliceWriteOnDrive: dataOf(
      await grantWrite(owner, operator, driveId, alice.address),
    ),
  };
  const ownerCounts = async () => ({
    drive: await countsOf(owner.client, driveId),
    d1: await countsOf(owner.client, d1),
    d2: await countsOf(owner.client, d2),
  });
  report.setup = {
    owner: { appKey: owner.identity.appKey, botAddress },
    alice: alice.address,
    bob: bob.address,
    operator: operator.address,
    driveId,
    documents: { d1, d2 },
    grants,
    ownerCounts: await ownerCounts(),
  };

  // (a) The documented path on a stock Switchboard: `this.syncManager.add`
  // from a subgraph mutation, then a restart on the same data directory.
  {
    const dataDir = freshDataDir("q26-stock");
    dirs.push(dataDir);
    const options = {
      renown,
      signInAs: "q26-alice",
      dataDir,
      package: PACKAGE,
      auth: enforcedAuth(alice),
    };
    let stock = track(await startTestSwitchboard(options));
    const ownerRemotesBefore = ownerSync.list().length;
    const added = dataOf(
      await gql(stock, alice, ADD_REMOTE, {
        name: "q26-stock-remote",
        driveId,
        url: owner.graphqlUrl,
      }),
    );
    const arrived = await until(
      async () =>
        (await stock.client.read.get(driveId).catch(() => null)) !== null,
      15_000,
    );
    const before = {
      added,
      driveArrivedWithin15s: Boolean(arrived),
      ownerRemotesBefore,
      ownerRemotesAfter: ownerSync.list().length,
      ownerCredentialLookupsForStockKey: lookupsFor(stock.identity.appKey),
    };
    const stockKey = stock.identity.appKey;
    await stopOne(stock);
    stock = track(await startTestSwitchboard(options));
    const after = {
      sameKey: stock.identity.appKey === stockKey,
      remotes: dataOf(await gql(stock, alice, LIST_REMOTES)),
      driveArrivedWithin10s: Boolean(
        await until(
          async () =>
            (await stock.client.read.get(driveId).catch(() => null)) !== null,
          10_000,
        ),
      ),
    };
    await stopOne(stock);
    report.a_stockRuntimeRemote = {
      beforeRestart: before,
      afterRestart: after,
    };
  }

  // (b) The alternative: a replica whose reactor uses the `connect` channel
  // scheme, delegated to Alice's address as a device. The remote is still
  // added through the subgraph's `this.syncManager.add`.
  const replicaDir = freshDataDir("q26-replica");
  dirs.push(replicaDir);
  let replica = await startReplica(replicaDir, "q26-alice");
  const replicaKey = replica.appKey;
  const addedOnReplica = dataOf(
    await gql(asSwitchboard(replica), alice, ADD_REMOTE, {
      name: "q26-replica-remote",
      driveId,
      url: owner.graphqlUrl,
    }),
  );
  const replicated = await until(async () => {
    const counts = {
      drive: await countsOf(replica.client, driveId),
      d1: await countsOf(replica.client, d1),
      d2: await countsOf(replica.client, d2),
    };
    return JSON.stringify(counts) === JSON.stringify(await ownerCounts())
      ? counts
      : null;
  }, 30_000);
  const history = async (client: typeof owner.client) =>
    (await signedOperations(client, d1)).map(
      (operation) => `${operation.scope}:${operation.index}:${operation.type}`,
    );
  report.b_replication = {
    added: addedOnReplica,
    replicaKey,
    replicaKeyDelegatedTo: replica.delegatedTo,
    switchboardIdentityIsTheDeviceKey:
      replica.handle.renown?.did === replicaKey,
    countsOnOwner: await ownerCounts(),
    countsOnReplica: replicated ?? {
      drive: await countsOf(replica.client, driveId),
      d1: await countsOf(replica.client, d1),
      d2: await countsOf(replica.client, d2),
    },
    sameHistoryForD1:
      JSON.stringify(await history(owner.client)) ===
      JSON.stringify(await history(replica.client)),
    bearerTokensRequestedByReplica: replica.tokenRequests.length,
    ownerRemotesNow: ownerSync.list().length,
  };

  // (c) Alice's Connect attached to the replica: her operation reaches the
  // owner, and the bot's operation reaches her, each with its signature.
  let aliceConnect: ClientPeer = track(
    await connectTo({
      name: "alice-connect",
      identity: alice,
      renown,
      graphqlUrl: replica.graphqlUrl,
    }),
  );
  await aliceConnect.attachDrive(driveId);
  const aliceHasD1 = await pullUntil(aliceConnect, () =>
    counterOf(aliceConnect.client, d1),
  );
  await run(aliceConnect.client, d1, [Spike.actions.increment({ by: 10 })]);
  const ownerGotAlice = await until(
    async () => (await counterOf(owner.client, d1)) === 11,
  );
  const lastIncrement = async (
    client: typeof owner.client,
    id: string,
    by: string,
  ) => {
    const operations = await signedOperations(client, id, ["global"]);
    return operations
      .filter(
        (operation) =>
          operation.type === "INCREMENT" && operation.address === by,
      )
      .at(-1);
  };
  const aliceOp = {
    connect: await lastIncrement(aliceConnect.client, d1, alice.address),
    replica: await lastIncrement(replica.client, d1, alice.address),
    owner: await lastIncrement(owner.client, d1, alice.address),
  };
  await run(owner.client, d2, [Spike.actions.increment({ by: 100 })]);
  const aliceGotBot = await pullUntil(
    aliceConnect,
    async () => (await counterOf(aliceConnect.client, d2)) === 102,
  );
  const botOp = {
    owner: await lastIncrement(owner.client, d2, botAddress),
    replica: await lastIncrement(replica.client, d2, botAddress),
    connect: await lastIncrement(aliceConnect.client, d2, botAddress),
  };
  const summary = (operation?: (typeof aliceOp)["owner"]) =>
    operation
      ? {
          actionId: operation.actionId,
          address: operation.address,
          appKey: operation.appKey,
          appName: operation.appName,
          signatures: operation.signatures,
        }
      : null;
  report.c_signatures = {
    aliceConnectReceivedD1: aliceHasD1 !== null,
    connectToOwner: {
      arrivedOnOwner: ownerGotAlice !== null,
      onConnect: summary(aliceOp.connect),
      sameOnReplica: sameSignature(aliceOp.connect, aliceOp.replica),
      sameOnOwner: sameSignature(aliceOp.connect, aliceOp.owner),
      sameActionId: aliceOp.connect?.actionId === aliceOp.owner?.actionId,
      ownerSignedItAgain: aliceOp.owner?.appKey === owner.identity.appKey,
      replicaSignedItAgain: aliceOp.owner?.appKey === replicaKey,
    },
    ownerToConnect: {
      arrivedOnConnect: aliceGotBot !== null,
      onOwner: summary(botOp.owner),
      sameOnReplica: sameSignature(botOp.owner, botOp.replica),
      sameOnConnect: sameSignature(botOp.owner, botOp.connect),
    },
  };

  // (d) Restart the replica on the same data directory while the owner
  // writes. Connect is stopped too: the replica's port changes.
  await stopOne(aliceConnect);
  await stopOne(replica);
  await run(owner.client, d1, [Spike.actions.increment({ by: 1000 })]);
  replica = await startReplica(replicaDir, "q26-alice");
  const remotesAfterRestart = dataOf(
    await gql(asSwitchboard(replica), alice, LIST_REMOTES),
  );
  const caughtUp = await until(
    async () => (await counterOf(replica.client, d1)) === 1011,
    30_000,
  );
  report.d_restart = {
    sameKey: replica.appKey === replicaKey,
    remotesAfterRestart,
    ownerWriteWhileDownArrived: caughtUp !== null,
    d1CounterOnReplica: await counterOf(replica.client, d1),
  };

  // (e) Which identity the replica presents, and which checks the owner runs
  // on an operation that comes through it.
  aliceConnect = track(
    await connectTo({
      name: "alice-connect-2",
      identity: alice,
      renown,
      graphqlUrl: replica.graphqlUrl,
    }),
  );
  await aliceConnect.attachDrive(driveId);
  await pullUntil(
    aliceConnect,
    async () => (await counterOf(aliceConnect.client, d1)) === 1011,
  );

  // e1. The in-document policy, checked on the owner against the signer:
  // the owner revokes Alice's execute grant on d2 while the replica is cut
  // off; Alice edits d2 offline-from-the-owner through the replica.
  gate.block(owner.url);
  await run(owner.client, d2, [removeGrant({ id: "alice-x" })]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const aliceOfflineEdit = await run(aliceConnect.client, d2, [
    Spike.actions.increment({ by: 7 }),
  ]);
  const replicaTookIt = await until(
    async () => (await counterOf(replica.client, d2)) === 109,
    10_000,
  );
  gate.unblock(owner.url);
  await until(async () => {
    const operations = await signedOperations(owner.client, d2, ["global"]);
    return (
      operations.some((operation) => operation.address === alice.address) ||
      null
    );
  }, 15_000);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  await pullUntil(aliceConnect, async () => false, 3000);
  const aliceIncrements = async (client: typeof owner.client) =>
    (await signedOperations(client, d2, ["global"]))
      .filter((operation) => operation.address === alice.address)
      .map(({ index, skip, type, error, deniedReason }) => ({
        index,
        skip,
        type,
        error,
        deniedReason,
      }));
  const replicaSync = switchboardSyncManager(
    replica as unknown as TestSwitchboard,
  );
  const replicaDeadLetters = (
    await replicaSync
      .listDeadLetters("q26-replica-remote", undefined, 20)
      .catch(() => ({ results: [] }))
  ).results.map((letter) => ({
    documentId: letter.documentId,
    errorMessage: firstMessage(letter.errorMessage),
  }));
  report.e1_policyThroughReplica = {
    connectJobStatus: aliceOfflineEdit,
    replicaAcceptedWhileCutOff: replicaTookIt !== null,
    requestsBlockedWhileCutOff: gate.blockedRequests,
    aliceOperationsOnD2: {
      owner: await aliceIncrements(owner.client),
      replica: await aliceIncrements(replica.client),
      connect: await aliceIncrements(aliceConnect.client),
    },
    d2Counter: {
      owner: await counterOf(owner.client, d2),
      replica: await counterOf(replica.client, d2),
      connect: await counterOf(aliceConnect.client, d2),
    },
    replicaDeadLetters,
  };

  // e2. The permission tables, checked on the owner against the caller of
  // the sync request: Bob's own device replica, admitted with READ only.
  {
    const bobDir = freshDataDir("q26-bob-replica");
    dirs.push(bobDir);
    const bobReplica = await startReplica(bobDir, "q26-bob");
    let addError: string | null = null;
    const addBeforeGrant = dataOf(
      await gql(asSwitchboard(bobReplica), bob, ADD_REMOTE, {
        name: "q26-bob-remote",
        driveId,
        url: owner.graphqlUrl,
      }),
    );
    const arrivedWithoutGrant = await until(
      async () => (await counterOf(bobReplica.client, d1)) !== null,
      8000,
    );
    const bobGrant = dataOf(
      await gql(
        owner,
        operator,
        `mutation($d: String!, $a: String!) { grantDocumentPermission(documentIdOrSlug: $d, userAddress: $a, permission: READ) { permission } }`,
        { d: driveId, a: bob.address },
      ),
    );
    const remotesNow = dataOf(
      await gql(asSwitchboard(bobReplica), bob, LIST_REMOTES),
    ) as {
      q26Remotes?: { name: string }[];
    };
    if (
      !remotesNow?.q26Remotes?.some(
        (remote) => remote.name === "q26-bob-remote",
      )
    ) {
      const readded = dataOf(
        await gql(asSwitchboard(bobReplica), bob, ADD_REMOTE, {
          name: "q26-bob-remote",
          driveId,
          url: owner.graphqlUrl,
        }),
      );
      addError = JSON.stringify(readded);
    }
    const arrivedWithRead = await until(
      async () => (await counterOf(bobReplica.client, d1)) === 1011,
      20_000,
    );
    const bobConnect = track(
      await connectTo({
        name: "bob-connect",
        identity: bob,
        renown,
        graphqlUrl: bobReplica.graphqlUrl,
      }),
    );
    await bobConnect.attachDrive(driveId);
    await pullUntil(
      bobConnect,
      async () => (await counterOf(bobConnect.client, d1)) === 1011,
    );
    const bobJob = await run(bobConnect.client, d1, [
      Spike.actions.increment({ by: 5 }),
    ]);
    await until(
      async () => (await counterOf(bobReplica.client, d1)) === 1016,
      10_000,
    );
    await new Promise((resolve) => setTimeout(resolve, 4000));
    const bobSync = switchboardSyncManager(
      bobReplica as unknown as TestSwitchboard,
    );
    const bobLetters = (
      await bobSync
        .listDeadLetters("q26-bob-remote", undefined, 20)
        .catch(() => ({ results: [] }))
    ).results.map((letter) => ({
      documentId: letter.documentId,
      errorMessage: firstMessage(letter.errorMessage),
    }));
    report.e2_tablesThroughReplica = {
      bobReplicaKey: bobReplica.appKey,
      addBeforeGrant,
      arrivedWithoutGrantWithin8s: arrivedWithoutGrant !== null,
      bobReadGrant: bobGrant,
      remoteKeptAfterRefusal: !addError,
      readdResult: addError,
      arrivedWithReadOnly: arrivedWithRead !== null,
      bobConnectJobStatus: bobJob,
      d1Counter: {
        owner: await counterOf(owner.client, d1),
        bobReplica: await counterOf(bobReplica.client, d1),
        bobConnect: await counterOf(bobConnect.client, d1),
      },
      bobReplicaDeadLetters: bobLetters,
      ownerCredentialLookupsForBobDevice: lookupsFor(bobReplica.appKey),
    };
    await stopOne(bobConnect);
    await stopOne(bobReplica);
  }

  // (f) Delegation of the replica's key, as the double records it.
  report.f_delegation = {
    replicaKey,
    delegatedTo: replica.delegatedTo,
    credentialAppName: "ticket-landia-device",
    ownerAndPeersLookedUpTheKey: lookupsFor(replicaKey),
    ownerAdmittedTheKeyAsAlice: (
      report.b_replication as { sameHistoryForD1: boolean }
    ).sameHistoryForD1,
  };

  // (g) The sending side opens the channel: a replica-built desktop owns a
  // drive the cloud doesn't hold and adds a remote naming the cloud.
  {
    const cloud = track(
      await startEnforcedSwitchboard({
        renown,
        operator,
        signInAs: "q26-cloud-bot",
        package: PACKAGE,
      }),
    );
    const desktopDrive = async (slug: string, target: TestSwitchboard) => {
      const write = await replica.client.write.drives.create({
        global: { name: slug },
        slug,
      });
      await write.readable;
      const doc = await createSpikeDocument(
        replica.client,
        write.documentId,
        `${slug}-doc`,
      );
      for (const id of [write.documentId, doc]) {
        await run(replica.client, id, [
          initializeAuth({
            version: 1,
            grants: policyFor({
              alice: alice.address,
              cloudBot: target.identity.address ?? "",
            }),
          }),
        ]);
      }
      await run(replica.client, doc, [
        Spike.actions.increment({ by: 3 }),
        Spike.actions.addItem({ id: "m1", label: "moved" }),
      ]);
      return { driveId: write.documentId, docId: doc };
    };
    const attempt = async (
      slug: string,
      preGrant: boolean,
      target: TestSwitchboard = cloud,
    ) => {
      const moved = await desktopDrive(slug, target);
      const grantsOnCloud = preGrant
        ? {
            drive: dataOf(
              await grantWrite(target, operator, moved.driveId, alice.address),
            ),
            doc: dataOf(
              await grantWrite(target, operator, moved.docId, alice.address),
            ),
          }
        : null;
      const added = dataOf(
        await gql(asSwitchboard(replica), alice, ADD_REMOTE, {
          name: `q26-move-${slug}`,
          driveId: moved.driveId,
          url: target.graphqlUrl,
        }),
      );
      const filled = await until(
        async () =>
          JSON.stringify(await countsOf(target.client, moved.docId)) ===
            JSON.stringify(await countsOf(replica.client, moved.docId)) || null,
        20_000,
      );
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const letters = (
        await replicaSync
          .listDeadLetters(`q26-move-${slug}`, undefined, 20)
          .catch(() => ({ results: [] }))
      ).results.map((letter) => ({
        documentId: letter.documentId,
        errorMessage: firstMessage(letter.errorMessage),
      }));
      return {
        grantsOnCloud,
        added,
        filledWithin20s: filled !== null,
        desktop: {
          drive: await countsOf(replica.client, moved.driveId),
          doc: await countsOf(replica.client, moved.docId),
        },
        cloud: {
          drive: await countsOf(target.client, moved.driveId),
          doc: await countsOf(target.client, moved.docId),
        },
        cloudRemotes: switchboardSyncManager(target).list().length,
        desktopDeadLetters: letters,
      };
    };
    report.g_sendingSide = {
      noGrantOnCloud: await attempt("q26-move-a", false),
      writeGrantedOnCloudFirst: await attempt("q26-move-b", true),
    };
    await stopOne(cloud);
    // Variant, labelled: the same cloud with `defaultProtection: false`, the
    // setting Q3 offers as the way members create documents through sync.
    const openCloud = track(
      await startTestSwitchboard({
        renown,
        signInAs: "q26-cloud-bot-2",
        package: PACKAGE,
        auth: { ...enforcedAuth(operator), defaultProtection: false },
      }),
    );
    (
      report.g_sendingSide as Record<string, unknown>
    ).variantDefaultProtectionOff = await attempt(
      "q26-move-c",
      false,
      openCloud,
    );
    await stopOne(openCloud);
  }
} catch (error) {
  report.error =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  gate.restore();
  for (const thing of [...started].reverse()) {
    await thing
      .stop()
      .catch((error: unknown) =>
        console.error("stop failed:", errorText(error)),
      );
  }
  for (const dir of dirs) removeDir(dir);
  await renown.stop();
}

console.log(writeReport("spikes/q26/last-run.json", report));
process.exit(report.error ? 1 : 0);
