// Spike Q18: do reducers, processors and Connect's operation history each see
// a verified signer, and does the history expose the resulting state?
// Run: pnpm spike:q18   (see README.md)
import { RenownCryptoSigner } from "@renown/sdk/node";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  RenownDouble,
  type TestIdentity,
} from "../../tests/harness/renown/index.js";
import { REPO_ROOT } from "../../tests/harness/switchboard/index.js";
import { startTwoReactors } from "../../tests/harness/two-reactors/index.js";
import { observeInConnect, type ConnectSighting } from "./connect/observe.js";
import { Spike } from "./model/index.js";
import { processorLog } from "./processor.js";

const MODEL = join(REPO_ROOT, "spikes/q18/model/index.ts");
const PROCESSOR = join(REPO_ROOT, "spikes/q18/processor.ts");
const version = (
  JSON.parse(
    readFileSync(
      join(REPO_ROOT, "node_modules/@powerhousedao/reactor/package.json"),
      "utf8",
    ),
  ) as { version: string }
).version;

type Expected = { who: string; address: string; appKey: string };

function forgedIdentity(
  mallory: TestIdentity,
  victim: TestIdentity,
): TestIdentity {
  return {
    ...mallory,
    name: `${mallory.name}-as-${victim.name}`,
    address: victim.address,
    signer: new RenownCryptoSigner(mallory.crypto, mallory.appName, {
      address: victim.address,
      networkId: "eip155",
      chainId: 1,
    }),
  };
}

process.on("unhandledRejection", (reason) => {
  console.error(
    "unhandled rejection:",
    reason instanceof Error ? reason.stack : reason,
  );
});

const renown = await RenownDouble.start();
const alice = await renown.identity("alice", "user");
const pair = await startTwoReactors({
  renown,
  user: alice,
  documentModels: [Spike],
  switchboard: {
    signInAs: "q18-bot",
    package: { documentModels: MODEL, processors: PROCESSOR },
  },
});
const { switchboard, peer } = pair;
const bot = switchboard.identity;
let connect: ConnectSighting | { error: string } = { error: "not run" };

try {
  const drive = await switchboard.client.write.drives.create({
    global: { name: "q18" },
    slug: "q18",
  });
  await drive.readable;
  await peer.attachDrive(drive.documentId);
  await pair.settle([drive.documentId]);

  // Alice works in her Connect (the client peer), which syncs to the Switchboard.
  const created = await peer.client.write.drives.addFile(
    drive.documentId,
    await peer.client.read.newDocument(Spike.documentModel.global.id, {
      name: "q18",
    }),
  );
  await created.readable;
  const documentId = created.documentId;
  const run = async (client: typeof peer.client, actions: object[]) => {
    const handle = await client.write.execute(
      documentId,
      "main",
      actions as never,
    );
    await handle.readable;
  };
  await run(peer.client, [
    Spike.actions.setBotAddress({ address: bot.address ?? "" }),
    Spike.actions.setText({
      text: "first",
      baseRevision: "r0",
      revision: "r1",
    }),
  ]);
  await pair.settle([drive.documentId, documentId]);

  // The bot writes through the Switchboard's own client, signed by its key.
  await run(switchboard.client, [
    Spike.actions.botStamp({ note: "stamped by the bot" }),
  ]);
  await pair.settle([documentId]);

  // Alice changes the text again, so a history can show the previous value.
  await run(peer.client, [
    Spike.actions.setText({
      text: "second",
      baseRevision: "r1",
      revision: "r2",
    }),
    Spike.actions.botStamp({ note: "alice tries the bot-only operation" }),
  ]);
  await pair.settle([documentId]);

  // Control: Mallory's key claims Alice's address. No credential binds them.
  const mallory = await renown.identity("mallory", "user");
  const forger = await pair.addPeer("mallory", forgedIdentity(mallory, alice));
  await forger.attachDrive(drive.documentId);
  await pair.settle([drive.documentId, documentId]);
  const forgedRun = await forger.client.write.execute(documentId, "main", [
    Spike.actions.setText({
      text: "forged",
      baseRevision: "r2",
      revision: "r3",
    }),
  ]);
  await forgedRun.readable;
  await pair.settle([documentId]);

  const observed = await pair.observe(documentId);
  const expected: Record<string, Expected> = {
    alice: {
      who: "alice (user)",
      address: alice.address,
      appKey: alice.appKey,
    },
    bot: {
      who: "q18-bot (Switchboard)",
      address: bot.address ?? "",
      appKey: bot.appKey,
    },
  };

  const sb = observed.switchboard;
  const sbState = (
    sb.state as { global: { seen: Record<string, unknown>[]; text: string } }
  ).global;
  const forgerView = observed.mallory;

  try {
    connect = await observeInConnect({
      renownUrl: renown.url,
      driveUrl: switchboard.driveUrl(drive.documentId),
      documentId,
      expectedOperations: sb.operations.length,
    });
  } catch (error) {
    connect = {
      error:
        error instanceof Error ? (error.stack ?? error.message) : String(error),
    };
  }

  const userOp = sb.operations.find(
    (operation) => operation.type === "SET_TEXT",
  );
  const botOp = sb.operations.find(
    (operation) => operation.type === "BOT_STAMP" && !operation.error,
  );
  const same = (a: unknown, b: string) =>
    typeof a === "string" && a.toLowerCase() === b.toLowerCase();
  const sees = (
    entry: { address?: unknown; appKey?: unknown } | undefined,
    who: Expected,
  ) =>
    Boolean(entry) &&
    same(entry?.address, who.address) &&
    same(entry?.appKey, who.appKey);
  const reducerEntry = (type: string, who: Expected) =>
    sbState.seen.find(
      (entry) => entry.actionType === type && same(entry.address, who.address),
    );
  const processorEntry = (index: number | undefined) =>
    processorLog().find(
      (entry) => entry.documentId === documentId && entry.index === index,
    );
  const connectOps = "operations" in connect ? connect.operations : [];
  const connectEntry = (index: number | undefined) => {
    const operation = connectOps.find((entry) => entry.index === index) as
      | {
          action?: {
            context?: {
              signer?: { user?: { address?: string }; app?: { key?: string } };
            };
          };
        }
      | undefined;
    const signer = operation?.action?.context?.signer;
    return signer
      ? { address: signer.user?.address, appKey: signer.app?.key }
      : undefined;
  };
  const operationKeys = [
    ...new Set(connectOps.flatMap((operation) => Object.keys(operation))),
  ].sort();
  const verdict = {
    reducerSeesUser: sees(
      reducerEntry("SET_TEXT", expected.alice),
      expected.alice,
    ),
    reducerSeesBot: sees(reducerEntry("BOT_STAMP", expected.bot), expected.bot),
    processorSeesUser: sees(
      {
        address: processorEntry(userOp?.index)?.signerAddress,
        appKey: processorEntry(userOp?.index)?.signerAppKey,
      },
      expected.alice,
    ),
    processorSeesBot: sees(
      {
        address: processorEntry(botOp?.index)?.signerAddress,
        appKey: processorEntry(botOp?.index)?.signerAppKey,
      },
      expected.bot,
    ),
    connectSeesUser: sees(connectEntry(userOp?.index), expected.alice),
    connectSeesBot: sees(connectEntry(botOp?.index), expected.bot),
    connectOperationFields: operationKeys,
    connectHistoryCarriesState: operationKeys.some((key) => /state/i.test(key)),
    processorGetsResultingState: processorLog().some(
      (entry) => entry.resultingStateText !== null,
    ),
    forgedOperationStoredOnSwitchboard: sb.operations.some(
      (operation) => operation.signerAppKey === mallory.appKey,
    ),
    connectConsultedRenownDouble: renown.lookups.some(
      (lookup) => lookup.client === "browser",
    ),
  };

  const report = {
    question: "Q18",
    verdict,
    powerhouse: version,
    flags:
      "documentDecisions, authEnforcement, authGroups, authConditions all on, both sides",
    identities: expected,
    switchboardOperations: sb.operations.map((operation) => ({
      index: operation.index,
      type: operation.type,
      error: operation.error,
      signerAddress: operation.signerAddress,
      signerAppKey: operation.signerAppKey,
    })),
    reducerSaw: {
      switchboard: sbState.seen,
      alicesConnect: (observed.peer.state as { global: { seen: unknown[] } })
        .global.seen,
    },
    processorSaw: processorLog().filter(
      (entry) => entry.documentId === documentId,
    ),
    connectHistorySaw: connect,
    forgedControl: {
      malloryKey: mallory.appKey,
      claimedAddress: alice.address,
      onMallorysPeer: forgerView?.operations.at(-1),
      mallorysDeadLetters: forgerView?.deadLetters,
      mallorysSyncStatus: forgerView?.syncStatus,
      storedOnSwitchboard: sb.operations.some(
        (operation) => operation.signerAppKey === mallory.appKey,
      ),
      switchboardDeadLetters: sb.deadLetters,
      switchboardSyncStatus: sb.syncStatus,
      switchboardText: sbState.text,
    },
    renownLookups: renown.lookups,
  };
  const shortened = JSON.stringify(
    report,
    (_key, value: unknown) =>
      typeof value === "string" && /^(0x[0-9a-f]{100,}|v2:.{40,})$/.test(value)
        ? `${value.slice(0, 20)}…`
        : value,
    2,
  );
  writeFileSync(join(REPO_ROOT, "spikes/q18/last-run.json"), `${shortened}\n`);
  console.log(shortened);
} finally {
  await pair.stop();
  await renown.stop();
}
// PGlite and the HTTP agents keep handles open after shutdown; the run is over.
process.exit(0);
