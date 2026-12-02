// Spike Q6: does a processor receive an operation whose reducer threw, and one
// a grant denied, and which fields carry the error or the verdict?
// Run: pnpm spike:q06   (see README.md)
import type { IReactorClient } from "@powerhousedao/reactor";
import { initializeAuth } from "document-model";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import {
  projectFeatureFlags,
  REPO_ROOT,
} from "../../tests/harness/switchboard/index.js";
import type { ClientPeer } from "../../tests/harness/two-reactors/index.js";
import {
  enforcedAuth,
  grantWrite,
  groupModule,
  observeAll,
  powerhouseVersion,
  settle,
  shorten,
  SPIKE_MODEL,
  startEnforcedSwitchboard,
  startPeer,
} from "../q02/enforced.js";
import { Spike } from "../q18/model/index.js";
import { deliveries } from "./processor.js";

const PROCESSOR = join(REPO_ROOT, "spikes/q06/processor.ts");

const report: Record<string, unknown> = {
  question: "Q6",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
};
const writes: Record<string, unknown>[] = [];
report.writes = writes;

async function write(
  label: string,
  client: IReactorClient,
  documentId: string,
  actions: object[],
) {
  try {
    const handle = await client.write.execute(
      documentId,
      "main",
      actions as never,
    );
    const receipt = await handle.readable;
    writes.push({
      label,
      status: receipt.job.status,
      result: receipt.job.result,
    });
  } catch (error) {
    writes.push({
      label,
      thrown:
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error),
    });
  }
}

const renown = await RenownDouble.start();
const operator = await renown.identity("q06-operator", "user");
const alice = await renown.identity("alice", "user");
const raw = await renown.identity("raw", "user");
const switchboard = await startEnforcedSwitchboard({
  renown,
  operator,
  signInAs: "q06-bot",
  package: { documentModels: SPIKE_MODEL, processors: PROCESSOR },
});
const peers: ClientPeer[] = [];

try {
  const botAddress = switchboard.identity.address ?? "";
  report.setup = {
    switchboardAuth: enforcedAuth(operator),
    featureFlags: projectFeatureFlags(),
    identities: {
      bot: `${botAddress} (the Switchboard; may run only auth operations on the guarded document)`,
      alice: `${alice.address} (granted execute on global)`,
      raw: `${raw.address} (no grant, a reactor with the four flags off)`,
    },
  };
  const drive = await switchboard.client.write.drives.create({
    global: { name: "q06" },
    slug: "q06",
  });
  await drive.readable;
  const driveId = drive.documentId;
  const addFile = async (name: string) => {
    const created = await switchboard.client.write.drives.addFile(
      driveId,
      await switchboard.client.read.newDocument(Spike.documentModel.global.id, {
        name,
      }),
    );
    await created.readable;
    return created.documentId;
  };

  const openId = await addFile("open");
  const guardedId = await addFile("guarded");
  await write(
    "guarded: INITIALIZE_AUTH by the bot",
    switchboard.client,
    guardedId,
    [
      initializeAuth({
        version: 1,
        grants: [
          {
            id: "alice",
            description: "alice writes",
            effect: "allow",
            principal: { address: alice.address },
            capability: { can: "execute", scope: "global" },
          },
          {
            id: "read",
            description: "everyone reads",
            effect: "allow",
            principal: { anyone: true },
            capability: { can: "read" },
          },
          {
            id: "bot-auth",
            description: "the bot administers the policy only",
            effect: "allow",
            principal: { address: botAddress },
            capability: { can: "execute", scope: "auth" },
          },
        ],
      }),
    ],
  );
  for (const who of [alice, raw]) {
    for (const id of [driveId, openId, guardedId]) {
      await grantWrite(switchboard, operator, id, who.address);
    }
  }

  // On the Switchboard itself.
  await write("switchboard: ADD_ITEM a (applies)", switchboard.client, openId, [
    Spike.actions.addItem({ id: "a", label: "first" }),
  ]);
  await write(
    "switchboard: ADD_ITEM a again (reducer throws DuplicateItem)",
    switchboard.client,
    openId,
    [Spike.actions.addItem({ id: "a", label: "again" })],
  );
  await write(
    "switchboard: INCREMENT 1 by the bot (no grant: denied)",
    switchboard.client,
    guardedId,
    [Spike.actions.increment({ by: 1 })],
  );

  // Loaded from client peers through sync.
  const group = await groupModule(switchboard);
  const alicePeer = await startPeer({
    name: "alice",
    identity: alice,
    renown,
    switchboard,
    group,
  });
  const rawPeer = await startPeer({
    name: "raw",
    identity: raw,
    renown,
    switchboard,
    group,
    featureFlags: {
      documentDecisions: false,
      authEnforcement: false,
      authGroups: false,
      authConditions: false,
    },
  });
  peers.push(alicePeer, rawPeer);
  for (const peer of peers) {
    await peer.attachDrive(driveId);
  }
  await settle(switchboard, peers, [driveId, openId, guardedId]);
  await write(
    "alice: INCREMENT 10 (granted, applies)",
    alicePeer.client,
    guardedId,
    [Spike.actions.increment({ by: 10 })],
  );
  await write(
    "alice: ADD_ITEM a (reducer throws DuplicateItem)",
    alicePeer.client,
    openId,
    [Spike.actions.addItem({ id: "a", label: "from alice" })],
  );
  await write(
    "raw: INCREMENT 100 (no grant; its own reactor doesn't enforce)",
    rawPeer.client,
    guardedId,
    [Spike.actions.increment({ by: 100 })],
  );
  report.settled = await settle(switchboard, peers, [openId, guardedId]);

  // Processors run after READ_READY; give delivery a moment past the settle.
  const deadline = Date.now() + 10_000;
  let seen = -1;
  while (Date.now() < deadline && deliveries().length !== seen) {
    seen = deliveries().length;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  report.stored = {
    open: await observeAll(switchboard, peers, openId, ["global"]),
    guarded: await observeAll(switchboard, peers, guardedId, ["global"]),
  };
  report.documents = { open: openId, guarded: guardedId };
  report.processorDeliveries = deliveries();
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  const text = shorten(report);
  writeFileSync(join(REPO_ROOT, "spikes/q06/last-run.json"), `${text}\n`);
  console.log(text);
  for (const peer of peers) {
    await peer.stop().catch(() => undefined);
  }
  await switchboard.stop().catch(() => undefined);
  await renown.stop().catch(() => undefined);
}
// PGlite and the HTTP agents keep handles open after shutdown; the run is over.
process.exit(0);
