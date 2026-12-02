// Spike Q2: do in-document grants with reactor-group roster principals decide
// who may write, on the Switchboard and in a Connect-style reactor, online and
// through an offline sync; does a drive's policy reach new documents; and what
// are the group document's state and operations?
// Run: pnpm spike:q02   (see README.md)
import type { IReactorClient } from "@powerhousedao/reactor";
import { initializeAuth, removeGrant, setGrant } from "document-model";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import {
  projectFeatureFlags,
  REPO_ROOT,
} from "../../tests/harness/switchboard/index.js";
import type { ClientPeer } from "../../tests/harness/two-reactors/index.js";
import { Spike } from "../q18/model/index.js";
import {
  enforcedAuth,
  gql,
  grantWrite,
  GROUP_TYPE,
  groupModule,
  observeAll,
  powerhouseVersion,
  settle,
  shorten,
  startEnforcedSwitchboard,
  startPeer,
} from "./enforced.js";

process.on("unhandledRejection", (reason) => {
  console.error(
    "unhandled rejection:",
    reason instanceof Error ? reason.message : reason,
  );
});

type Grant = Parameters<typeof initializeAuth>[0]["grants"][number];

const report: Record<string, unknown> = {
  question: "Q2",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
};
const steps: Record<string, unknown>[] = [];
report.steps = steps;

/** Runs actions and records the outcome the writer gets back. */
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
    const receipt = await Promise.race([
      handle.readable,
      new Promise<never>((_, reject) =>
        setTimeout(() => {
          reject(new Error("not readable after 20 s"));
        }, 20_000),
      ),
    ]);
    const outcome = {
      label,
      status: receipt.job.status,
      result: receipt.job.result,
    };
    steps.push(outcome);
    return outcome;
  } catch (error) {
    const outcome = {
      label,
      thrown:
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error),
    };
    steps.push(outcome);
    return outcome;
  }
}

const renown = await RenownDouble.start();
const operator = await renown.identity("q02-operator", "user");
const alice = await renown.identity("alice", "user");
const carol = await renown.identity("carol", "user");
const mallory = await renown.identity("mallory", "user");
const raw = await renown.identity("raw", "user");
const switchboard = await startEnforcedSwitchboard({
  renown,
  operator,
  signInAs: "q02-bot",
});
const peers: ClientPeer[] = [];

try {
  const bot = switchboard.identity;
  const botAddress = bot.address ?? "";
  const group = await groupModule(switchboard);
  report.setup = {
    switchboardAuth: enforcedAuth(operator),
    featureFlags: projectFeatureFlags(),
    identities: {
      operator: `${operator.address} (in ADMINS, never writes documents)`,
      bot: `${botAddress} (the Switchboard, signed in as q02-bot)`,
      alice: `${alice.address} (in the group)`,
      carol: `${carol.address} (in the group, removed while offline)`,
      mallory: `${mallory.address} (outside the group)`,
      raw: `${raw.address} (outside the group, a reactor with the four flags off)`,
    },
  };

  // The workspace drive, created by the bot; the drive gate admits every peer.
  const drive = await switchboard.client.write.drives.create({
    global: { name: "q02" },
    slug: "q02",
  });
  await drive.readable;
  const driveId = drive.documentId;

  const addFile = async (
    client: IReactorClient,
    type: string,
    name: string,
    options: object = {},
  ) => {
    const created = await client.write.drives.addFile(
      driveId,
      await client.read.newDocument(type, { name, ...options }),
    );
    await created.readable;
    return created.documentId;
  };

  // The roster: a reactor-group the bot creates and owns.
  const groupId = await addFile(switchboard.client, GROUP_TYPE, "members");
  const ownsGroup: Grant[] = [
    {
      id: "bot",
      description: "the bot edits the roster",
      effect: "allow",
      principal: { address: botAddress },
      capability: { can: "execute" },
    },
    {
      id: "read",
      description: "everyone reads the roster",
      effect: "allow",
      principal: { anyone: true },
      capability: { can: "read" },
    },
  ];
  await write(
    "group: INITIALIZE_AUTH by the bot",
    switchboard.client,
    groupId,
    [initializeAuth({ version: 1, grants: ownsGroup })],
  );
  const groupActions = group.actions as Record<
    string,
    (input: object) => object
  >;
  await write(
    "group: SET_GROUP_NAME, ADD_MEMBER alice, ADD_MEMBER carol",
    switchboard.client,
    groupId,
    [
      groupActions.setGroupName({ name: "members" }),
      groupActions.addMember({ address: alice.address }),
      groupActions.addMember({ address: carol.address }),
    ],
  );

  // The ticket stand-in: the spike model, with a policy naming the group.
  const documentId = await addFile(
    switchboard.client,
    Spike.documentModel.global.id,
    "ticket",
  );
  const ticketPolicy: Grant[] = [
    {
      id: "members",
      description: "group members write",
      effect: "allow",
      principal: { group: groupId },
      capability: { can: "execute", scope: "global" },
    },
    {
      id: "bot",
      description: "the bot writes everything",
      effect: "allow",
      principal: { address: botAddress },
      capability: { can: "execute" },
    },
    {
      id: "read",
      description: "everyone reads",
      effect: "allow",
      principal: { anyone: true },
      capability: { can: "read" },
    },
  ];
  await write(
    "ticket: INITIALIZE_AUTH by the bot",
    switchboard.client,
    documentId,
    [initializeAuth({ version: 1, grants: ticketPolicy })],
  );

  const gate: Record<string, unknown> = {};
  for (const who of [alice, carol, mallory, raw]) {
    for (const id of [driveId, groupId, documentId]) {
      gate[
        `${who.name}@${id === driveId ? "drive" : id === groupId ? "group" : "ticket"}`
      ] = (await grantWrite(switchboard, operator, id, who.address)).status;
    }
  }
  report.driveGateGrants = gate;

  const start = async (
    name: string,
    identity: typeof alice,
    flagsOff = false,
  ) => {
    const peer = await startPeer({
      name,
      identity,
      renown,
      switchboard,
      group,
      featureFlags: flagsOff
        ? {
            documentDecisions: false,
            authEnforcement: false,
            authGroups: false,
            authConditions: false,
          }
        : undefined,
    });
    await peer.attachDrive(driveId);
    peers.push(peer);
    return peer;
  };
  const alicePeer = await start("alice", alice);
  const carolPeer = await start("carol", carol);
  const malloryPeer = await start("mallory", mallory);
  const rawPeer = await start("raw", raw, true);
  report.initialSyncSettled = await settle(switchboard, peers, [
    driveId,
    groupId,
    documentId,
  ]);
  report.groupOnEachSide = await observeAll(switchboard, peers, groupId);

  // 1. The Switchboard's prediction for each caller (evaluateActions, as useCanExecute asks).
  const candidates = [{ scope: "global", type: "INCREMENT", input: { by: 1 } }];
  const predictions: Record<string, unknown> = {};
  for (const who of [alice, mallory]) {
    predictions[who.name] = (
      await gql(
        switchboard,
        who,
        `query($d: String!, $c: [ActionCandidateInput!]!) {
          evaluateActions(documentIdOrSlug: $d, candidates: $c) { evaluations { decision reason } allAllowed }
        }`,
        { d: documentId, c: candidates },
      )
    ).body;
  }
  report.switchboardPredictions = predictions;

  // 2. Online writes from each peer.
  await write(
    "online: alice INCREMENT 1 (in the group)",
    alicePeer.client,
    documentId,
    [Spike.actions.increment({ by: 1 })],
  );
  await write(
    "online: mallory INCREMENT 10 (outside, enforcing reactor)",
    malloryPeer.client,
    documentId,
    [Spike.actions.increment({ by: 10 })],
  );
  await write(
    "online: raw INCREMENT 100 (outside, flags-off reactor)",
    rawPeer.client,
    documentId,
    [Spike.actions.increment({ by: 100 })],
  );
  report.onlineSettled = await settle(switchboard, peers, [documentId]);
  report.online = await observeAll(switchboard, peers, documentId, ["global"]);

  // 3. Offline. Mallory edits offline. Carol edits offline, the bot removes
  // her from the group, and she edits again, all before either reconnects.
  malloryPeer.link.online = false;
  carolPeer.link.online = false;
  await write(
    "offline: mallory INCREMENT 1000",
    malloryPeer.client,
    documentId,
    [Spike.actions.increment({ by: 1000 })],
  );
  await write(
    "offline: carol INCREMENT 10000 (still a member)",
    carolPeer.client,
    documentId,
    [Spike.actions.increment({ by: 10_000 })],
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  await write(
    "group: REMOVE_MEMBER carol by the bot",
    switchboard.client,
    groupId,
    [groupActions.removeMember({ address: carol.address })],
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  await write(
    "offline: carol INCREMENT 100000 (after her removal)",
    carolPeer.client,
    documentId,
    [Spike.actions.increment({ by: 100_000 })],
  );
  report.beforeReconnect = await observeAll(
    switchboard,
    [carolPeer, malloryPeer],
    documentId,
    ["global"],
  );
  malloryPeer.link.online = true;
  carolPeer.link.online = true;
  report.offlineSettled = await settle(switchboard, peers, [
    groupId,
    documentId,
  ]);
  report.afterReconnect = await observeAll(switchboard, peers, documentId, [
    "global",
  ]);

  // 4. A drive policy, then documents created in the drive afterwards.
  const drivePolicy: Grant[] = [
    {
      id: "members",
      description: "group members write",
      effect: "allow",
      principal: { group: groupId },
      capability: { can: "execute" },
    },
    {
      id: "bot",
      description: "the bot writes everything",
      effect: "allow",
      principal: { address: botAddress },
      capability: { can: "execute" },
    },
    {
      id: "read",
      description: "everyone reads",
      effect: "allow",
      principal: { anyone: true },
      capability: { can: "read" },
    },
  ];
  await write(
    "drive: INITIALIZE_AUTH by the bot",
    switchboard.client,
    driveId,
    [initializeAuth({ version: 1, grants: drivePolicy })],
  );
  await settle(switchboard, peers, [driveId]);
  report.drivePolicy = (
    await observeAll(switchboard, [], driveId, ["auth"])
  ).switchboard.auth;

  // 4a. Alice, a member with WRITE on the drive in the permission tables, creates a document in her Connect.
  const peerChildId = await addFile(
    alicePeer.client,
    Spike.documentModel.global.id,
    "created by alice in her Connect",
  );
  await settle(switchboard, peers, [driveId, peerChildId]);
  report.peerCreatedChild = await observeAll(
    switchboard,
    [alicePeer],
    peerChildId,
    ["global", "auth"],
  );

  // 4b. The bot creates a document in the drive after the drive policy.
  const childId = await addFile(
    switchboard.client,
    Spike.documentModel.global.id,
    "created after the drive policy",
  );
  await grantWrite(switchboard, operator, childId, mallory.address);
  await settle(switchboard, peers, [driveId, childId]);
  await write(
    "drive child: mallory INCREMENT 1 (outside the group)",
    malloryPeer.client,
    childId,
    [Spike.actions.increment({ by: 1 })],
  );
  await settle(switchboard, peers, [childId]);
  report.driveChild = await observeAll(
    switchboard,
    [alicePeer, malloryPeer],
    childId,
  );

  // 4c. The alternative: the creator puts the policy in the new document's initial state.
  let stamped: Record<string, unknown>;
  try {
    const stampedId = await addFile(
      switchboard.client,
      Spike.documentModel.global.id,
      "policy in initialState",
      {
        initialState: { auth: { version: 1, grants: ticketPolicy } },
      },
    );
    await grantWrite(switchboard, operator, stampedId, mallory.address);
    await settle(switchboard, peers, [driveId, stampedId]);
    await write(
      "initialState child: mallory INCREMENT 1 (outside the group)",
      malloryPeer.client,
      stampedId,
      [Spike.actions.increment({ by: 1 })],
    );
    await write(
      "initialState child: alice INCREMENT 1 (in the group)",
      alicePeer.client,
      stampedId,
      [Spike.actions.increment({ by: 1 })],
    );
    await settle(switchboard, peers, [stampedId]);
    stamped = await observeAll(
      switchboard,
      [alicePeer, malloryPeer],
      stampedId,
    );
  } catch (error) {
    stamped = {
      thrown: error instanceof Error ? error.message : String(error),
    };
  }
  report.initialStatePolicy = stamped;

  // 4d. Who may stamp INITIALIZE_AUTH on a document the bot created: alice, then the bot.
  const lateId = await addFile(
    switchboard.client,
    Spike.documentModel.global.id,
    "stamped after creation",
  );
  await grantWrite(switchboard, operator, lateId, alice.address);
  await settle(switchboard, peers, [driveId, lateId]);
  await write(
    "late child: INITIALIZE_AUTH by alice (not the creator)",
    alicePeer.client,
    lateId,
    [initializeAuth({ version: 1, grants: ticketPolicy })],
  );
  await settle(switchboard, peers, [lateId]);
  await write(
    "late child: INITIALIZE_AUTH by the bot (the creator)",
    switchboard.client,
    lateId,
    [initializeAuth({ version: 1, grants: ticketPolicy })],
  );
  await settle(switchboard, peers, [lateId]);
  report.creatorStamp = await observeAll(switchboard, [alicePeer], lateId, [
    "auth",
  ]);

  // 5. A group with no policy of its own: can an outsider join it?
  const openGroupId = await addFile(
    switchboard.client,
    GROUP_TYPE,
    "open roster",
  );
  await grantWrite(switchboard, operator, openGroupId, mallory.address);
  await settle(switchboard, peers, [driveId, openGroupId]);
  await write(
    "open group: mallory ADD_MEMBER mallory",
    malloryPeer.client,
    openGroupId,
    [groupActions.addMember({ address: mallory.address })],
  );
  await write(
    "owned group: mallory ADD_MEMBER mallory",
    malloryPeer.client,
    groupId,
    [groupActions.addMember({ address: mallory.address })],
  );
  await settle(switchboard, peers, [openGroupId, groupId]);
  report.openGroup = await observeAll(switchboard, [malloryPeer], openGroupId, [
    "global",
  ]);
  report.ownedGroupAfterMallory = await observeAll(
    switchboard,
    [malloryPeer],
    groupId,
    ["global"],
  );

  // 6. The group document's shape and operations.
  const groupDocument = await switchboard.client.read.get(groupId);
  report.groupShape = {
    documentType: groupDocument.header.documentType,
    stateScopes: Object.keys(groupDocument.state),
    global: (groupDocument.state as unknown as { global: unknown }).global,
    auth: (groupDocument.state as { auth: unknown }).auth,
    actionCreators: Object.keys(group.actions),
    operations: (
      group.documentModel.global.specifications.at(-1)?.modules ?? []
    ).flatMap((module) =>
      module.operations.map((operation) => ({
        name: operation.name,
        scope: operation.scope,
        input: operation.schema,
        errors: operation.errors.map((error) => error.name),
      })),
    ),
    authActionCreators: [initializeAuth.name, setGrant.name, removeGrant.name],
  };
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  const text = shorten(report);
  writeFileSync(join(REPO_ROOT, "spikes/q02/last-run.json"), `${text}\n`);
  console.log(text);
  for (const peer of peers) {
    await peer.stop().catch(() => undefined);
  }
  await switchboard.stop().catch(() => undefined);
  await renown.stop().catch(() => undefined);
}
// PGlite and the HTTP agents keep handles open after shutdown; the run is over.
process.exit(0);
