// Spike Q38: which Switchboard settings and which document policies make the
// role model of 04 hold end to end, and what must a solo workspace carry
// from its first day so it can be shared later?
// Run: pnpm spike:q38   (see README.md)
import { DriveCollectionId, PollBehavior } from "@powerhousedao/reactor";
import { RenownCryptoSigner } from "@renown/sdk/node";
import { initializeAuth, setGrant } from "document-model";
import { join } from "node:path";
import {
  RenownDouble,
  type TestIdentity,
} from "../../tests/harness/renown/index.js";
import {
  projectFeatureFlags,
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import type { ClientPeer } from "../../tests/harness/two-reactors/index.js";
import {
  GROUP_TYPE,
  groupModule,
  settle,
  SPIKE_MODEL,
  startPeer,
} from "../q02/enforced.js";
import { graphql, POWERHOUSE_VERSION, writeReport } from "../q03/lib.js";
import { Spike } from "../q18/model/index.js";
import {
  addTo,
  adopt,
  attach,
  compare,
  createRestrictedProject,
  createWorkspace,
  documentPolicy,
  draft,
  executeOverGraphql,
  groupActionsOf,
  holds,
  OPS,
  permissionService,
  readOver,
  run,
  signersOf,
  syncView,
  type Grant,
} from "./lib.js";

process.on("unhandledRejection", (reason) => {
  console.error(
    "unhandled rejection:",
    reason instanceof Error ? reason.message : reason,
  );
});

const ONLY = process.env.Q38_ONLY;
const SUBGRAPHS = join(REPO_ROOT, "spikes/q38/subgraphs.ts");
const FLAGS_OFF = {
  documentDecisions: false,
  authEnforcement: false,
  authGroups: false,
  authConditions: false,
};

const report: Record<string, unknown> = {
  question: "Q38",
  powerhouse: POWERHOUSE_VERSION,
  ranAt: new Date().toISOString(),
  featureFlags: projectFeatureFlags(),
};

const renown = await RenownDouble.start();
const operator = await renown.identity("q38-operator");
const olivia = await renown.identity("q38-olivia"); // owner
const adam = await renown.identity("q38-adam"); // admin
const mia = await renown.identity("q38-mia"); // member
const gus = await renown.identity("q38-gus"); // guest
const rita = await renown.identity("q38-rita"); // member, raw client
const rex = await renown.identity("q38-rex"); // member, then guest, then removed
const nina = await renown.identity("q38-nina"); // added later
const otto = await renown.identity("q38-otto"); // outsider, no table grant
const solo = await renown.identity("q38-solo"); // the solo desktop's user
const friend = await renown.identity("q38-friend"); // shared with later

report.identities = Object.fromEntries(
  [operator, olivia, adam, mia, gus, rita, rex, nina, otto, solo, friend].map(
    (who) => [who.name, who.address],
  ),
);

/** A member's key that claims another member's address (no credential binds them). */
function forged(member: TestIdentity, victim: TestIdentity): TestIdentity {
  return {
    ...member,
    name: `${member.name}-as-${victim.name}`,
    signer: new RenownCryptoSigner(member.crypto, member.appName, {
      address: victim.address,
      networkId: "eip155",
      chainId: 1,
    }),
  };
}

function hostedAuth(defaultProtection: boolean) {
  return {
    enabled: true,
    resolveIdentity: true,
    admins: [operator.address],
    documentPermissions: { enabled: true },
    defaultProtection,
    requireAuthenticatedCaller: true,
  };
}

const live: { peers: ClientPeer[]; switchboards: TestSwitchboard[] } = {
  peers: [],
  switchboards: [],
};
async function stopPeer(peer: ClientPeer) {
  await peer.stop().catch(() => undefined);
  live.peers = live.peers.filter((entry) => entry !== peer);
}
async function stopAll() {
  for (const peer of live.peers) {
    await peer.stop().catch(() => undefined);
  }
  for (const sb of live.switchboards) {
    await sb.stop().catch(() => undefined);
  }
  live.peers = [];
  live.switchboards = [];
}

async function peerOf(
  sb: TestSwitchboard,
  identity: TestIdentity,
  name: string,
  flagsOff = false,
) {
  const peer = await startPeer({
    name,
    identity,
    renown,
    switchboard: sb,
    group: await groupModule(sb),
    featureFlags: flagsOff ? FLAGS_OFF : undefined,
  });
  live.peers.push(peer);
  return peer;
}

const grant = (
  id: string,
  principal: Grant["principal"],
  capability: Grant["capability"],
): Grant => ({ id, description: id, effect: "allow", principal, capability });

// ---------------------------------------------------------------------------
// Run A, the recipe: defaultProtection off, every drive protected explicitly,
// every document born with its policy.
// ---------------------------------------------------------------------------
async function recipe() {
  const auth = hostedAuth(false);
  const sb = await startTestSwitchboard({
    renown,
    signInAs: "q38-bot",
    auth,
    package: { documentModels: SPIKE_MODEL },
  });
  live.switchboards.push(sb);
  const bot = sb.identity.address ?? "";
  const service = permissionService(sb);
  const groupActions = groupActionsOf(await groupModule(sb));
  const out: Record<string, unknown> = {
    settings: { ...auth, admins: ["the operator"] },
    bot,
  };

  // 1. Workspace creation by the bot.
  const ws = await createWorkspace({
    sb,
    name: "acme",
    owners: [olivia.address],
    admins: [adam.address],
    members: [mia.address, rita.address, rex.address],
    guests: [gus.address],
    admit: [olivia, adam, mia, rita, rex, gus].map((who) => who.address),
    outsider: otto,
    protectExplicitly: true,
  });
  const docs = {
    drive: ws.driveId,
    owners: ws.rosters.owners,
    members: ws.rosters.members,
    bots: ws.rosters.bots,
    workspace: ws.workspaceDocId,
    T1: ws.ticketId,
  };
  const authHistory: Record<string, unknown> = {};
  for (const [label, id] of Object.entries(docs)) {
    const authOps = await sb.client.read
      .getOperations(id, { scopes: ["auth"] }, undefined, {
        cursor: "",
        limit: 50,
      })
      .catch(() => ({ results: [] }));
    const documentOps = await sb.client.read
      .getOperations(id, { scopes: ["document"] }, undefined, {
        cursor: "",
        limit: 50,
      })
      .catch(() => ({ results: [] }));
    const upgrade = documentOps.results.find(
      (operation) => operation.action.type === "UPGRADE_DOCUMENT",
    );
    authHistory[label] = {
      policyInTheCreatingUpgrade: Boolean(
        (
          upgrade?.action.input as {
            initialState?: { auth?: { version?: number } };
          }
        )?.initialState?.auth?.version,
      ),
      authScopeOperations: authOps.results.map(
        (operation) => operation.action.type,
      ),
      policyNow: (await holds(sb.client, id)) as unknown,
    };
  }
  // A document outside every drive: no table row protects it under
  // defaultProtection off. Does its own policy keep an outsider out?
  const orphan = await draft(
    sb.client,
    Spike.documentModel.global.id,
    "orphan with a policy",
    documentPolicy(ws.rosters, bot),
  );
  await (
    await sb.client.write.create(orphan)
  ).readable;
  const bare = await draft(
    sb.client,
    Spike.documentModel.global.id,
    "orphan without a policy",
  );
  await (
    await sb.client.write.create(bare)
  ).readable;
  out.creation = {
    steps: ws.steps,
    authHistory,
    outsiderReadsOrphanWithPolicy: await readOver(sb, otto, orphan.header.id),
    outsiderReadsOrphanWithoutPolicy: await readOver(sb, otto, bare.header.id),
  };

  const oliviaPeer = await peerOf(sb, olivia, "olivia");
  const adamPeer = await peerOf(sb, adam, "adam");
  const miaPeer = await peerOf(sb, mia, "mia");
  const gusPeer = await peerOf(sb, gus, "gus");
  const ritaPeer = await peerOf(sb, rita, "rita-flags-off", true);
  const rexPeer = await peerOf(sb, rex, "rex");
  const team = [oliviaPeer, adamPeer, miaPeer, gusPeer, ritaPeer, rexPeer];
  const attached: Record<string, string> = {};
  for (const peer of team) {
    attached[peer.name] = (await attach(peer, ws.driveId)).outcome;
  }
  const ottoPeer = await peerOf(sb, otto, "otto");
  attached.otto = (await attach(ottoPeer, ws.driveId)).outcome;
  await stopPeer(ottoPeer);
  const ids = Object.values(docs);
  const settledAtStart = await settle(sb, team, ids, 60_000);
  out.firstSync = {
    attached,
    settled: settledAtStart,
    holdings: await compare(
      {
        switchboard: sb.client,
        olivia: oliviaPeer.client,
        mia: miaPeer.client,
        gus: gusPeer.client,
      },
      {
        T1: ws.ticketId,
        workspace: ws.workspaceDocId,
        members: ws.rosters.members,
      },
    ),
    outsiderGraphqlReads: {
      drive: await readOver(sb, otto, ws.driveId),
      T1: await readOver(sb, otto, ws.ticketId),
    },
  };

  // 2. A member creates documents from her Connect, online and offline.
  const policy = documentPolicy(ws.rosters, bot);
  const m1 = await addTo(
    miaPeer.client,
    ws.driveId,
    await draft(
      miaPeer.client,
      Spike.documentModel.global.id,
      "M1 by mia, online",
      policy,
    ),
  );
  const m1Edit = await run(miaPeer.client, m1.id, [
    Spike.actions.increment({ by: 5 }),
  ]);
  miaPeer.link.online = false;
  const m2 = await addTo(
    miaPeer.client,
    ws.driveId,
    await draft(
      miaPeer.client,
      Spike.documentModel.global.id,
      "M2 by mia, offline",
      policy,
    ),
  );
  const m2Edit = await run(miaPeer.client, m2.id, [
    Spike.actions.increment({ by: 7 }),
  ]);
  const beforeReconnect = await holds(sb.client, m2.id);
  miaPeer.link.online = true;
  const memberCreatedSettled = await settle(
    sb,
    team,
    [ws.driveId, m1.id, m2.id],
    60_000,
  );

  // A document born with its policy in its initial state and not adopted:
  // the first change to its policy.
  const u1 = await addTo(
    miaPeer.client,
    ws.driveId,
    await draft(
      miaPeer.client,
      Spike.documentModel.global.id,
      "U1 by mia, never adopted",
      policy,
    ),
  );
  await settle(sb, team, [ws.driveId, u1.id], 30_000);
  const unadopted = {
    "bot SET_GRANT (an unrelated read grant)": await run(sb.client, u1.id, [
      setGrant({
        grant: grant("unrelated", { address: otto.address }, { can: "read" }),
      }),
    ]),
    "bot INCREMENT 100 after it": await run(sb.client, u1.id, [
      Spike.actions.increment({ by: 100 }),
    ]),
  } as Record<string, unknown>;
  await settle(sb, team, [u1.id], 30_000);
  unadopted["mia INCREMENT 10000 after it"] = await run(miaPeer.client, u1.id, [
    Spike.actions.increment({ by: 10_000 }),
  ]);
  await settle(sb, team, [u1.id], 30_000);
  unadopted.holdings = await compare(
    {
      switchboard: sb.client,
      olivia: oliviaPeer.client,
      mia: miaPeer.client,
      gus: gusPeer.client,
    },
    { U1: u1.id },
  );
  unadopted.syncStatus = {
    mia: await syncView(miaPeer, u1.id),
    olivia: await syncView(oliviaPeer, u1.id),
  };

  // Control: the same changes on a document whose policy came from an
  // INITIALIZE_AUTH operation instead of its initial state.
  const i1 = await addTo(
    sb.client,
    ws.driveId,
    await draft(
      sb.client,
      Spike.documentModel.global.id,
      "I1, policy by INITIALIZE_AUTH",
    ),
  );
  const initialized = {
    "bot INITIALIZE_AUTH": await run(sb.client, i1.id, [
      initializeAuth(policy),
    ]),
  } as Record<string, unknown>;
  await settle(sb, team, [ws.driveId, i1.id], 30_000);
  initialized["bot SET_GRANT (an unrelated read grant)"] = await run(
    sb.client,
    i1.id,
    [
      setGrant({
        grant: grant("unrelated", { address: otto.address }, { can: "read" }),
      }),
    ],
  );
  initialized["bot INCREMENT 100 after it"] = await run(sb.client, i1.id, [
    Spike.actions.increment({ by: 100 }),
  ]);
  await settle(sb, team, [i1.id], 30_000);
  initialized["mia INCREMENT 10000 after it"] = await run(
    miaPeer.client,
    i1.id,
    [Spike.actions.increment({ by: 10_000 })],
  );
  await settle(sb, team, [i1.id], 30_000);
  initialized.holdings = await compare(
    {
      switchboard: sb.client,
      olivia: oliviaPeer.client,
      mia: miaPeer.client,
      gus: gusPeer.client,
    },
    { I1: i1.id },
  );

  // The owner's bot adopts M1 and M2 when they arrive, as a processor would.
  const adoption = {
    M1: await adopt(sb.client, m1.id, policy),
    M2: await adopt(sb.client, m2.id, policy),
  };
  await settle(sb, team, [m1.id, m2.id], 30_000);
  // Who may write the policy of M1, and can the bot still write to it?
  const extraRead = grant(
    "extra-read",
    { address: otto.address },
    { can: "read" },
  );
  const policyWriters = {
    mia: await run(miaPeer.client, m1.id, [setGrant({ grant: extraRead })]),
    adam: await run(adamPeer.client, m1.id, [
      setGrant({ grant: { ...extraRead, id: "adam-grant" } }),
    ]),
    bot: await run(sb.client, m1.id, [
      setGrant({ grant: { ...extraRead, id: "bot-grant" } }),
    ]),
  };
  const botWrites = {
    increment: await run(sb.client, m1.id, [
      Spike.actions.increment({ by: 100 }),
    ]),
    setBotAddress: await run(sb.client, m1.id, [
      Spike.actions.setBotAddress({ address: bot }),
    ]),
    botStamp: await run(sb.client, m1.id, [
      Spike.actions.botStamp({ note: "numbered" }),
    ]),
  };
  await settle(sb, team, [m1.id], 30_000);
  const m1AfterBot = await run(miaPeer.client, m1.id, [
    Spike.actions.increment({ by: 1000 }),
  ]);

  // A member's client writes a policy of its own choosing into a document it
  // creates: itself as creator, anyone executes.
  const chosen = {
    version: 1 as const,
    creator: mia.appKey,
    grants: [
      grant("anyone-reads", { anyone: true }, { can: "read" }),
      grant(
        "anyone-executes",
        { anyone: true },
        { can: "execute", scope: "global" },
      ),
    ],
  };
  const m3 = await addTo(
    miaPeer.client,
    ws.driveId,
    await draft(
      miaPeer.client,
      Spike.documentModel.global.id,
      "M3, a policy mia chose",
      chosen,
    ),
  );
  await settle(sb, team, [ws.driveId, m3.id], 30_000);
  const m3Writes = {
    gusFieldEdit: await run(gusPeer.client, m3.id, [
      Spike.actions.increment({ by: 3 }),
    ]),
    gusAdminOnly: await run(gusPeer.client, m3.id, [
      Spike.actions.addItem({ id: "x", label: "x" }),
      Spike.actions.renameItem({ id: "x", label: "renamed by a guest" }),
    ]),
    botIncrement: await run(sb.client, m3.id, [
      Spike.actions.increment({ by: 1 }),
    ]),
    miaRewritesPolicyLater: await run(miaPeer.client, m3.id, [
      setGrant({
        grant: grant("mia-adds", { address: otto.address }, { can: "read" }),
      }),
    ]),
    adamRewritesPolicy: await run(adamPeer.client, m3.id, [
      setGrant({
        grant: grant("adam-adds", { address: otto.address }, { can: "read" }),
      }),
    ]),
  };

  // A guest's Connect creates a document.
  const g1 = await addTo(
    gusPeer.client,
    ws.driveId,
    await draft(
      gusPeer.client,
      Spike.documentModel.global.id,
      "G1 by gus",
      policy,
    ),
  );
  await settle(sb, team, [ws.driveId, m1.id, m2.id, m3.id, g1.id], 30_000);
  out.memberCreates = {
    online: {
      id: m1.id,
      create: m1.outcome,
      edit: m1Edit,
      mia: await syncView(miaPeer, m1.id),
    },
    offline: {
      id: m2.id,
      create: m2.outcome,
      edit: m2Edit,
      switchboardBeforeReconnect: beforeReconnect,
      mia: await syncView(miaPeer, m2.id),
    },
    settled: memberCreatedSettled,
    holdings: await compare(
      {
        switchboard: sb.client,
        olivia: oliviaPeer.client,
        mia: miaPeer.client,
        gus: gusPeer.client,
      },
      { M1: m1.id, M2: m2.id },
    ),
    tableProtection: {
      outsiderReadsM1: await readOver(sb, otto, m1.id),
      memberReadsM1: await readOver(sb, adam, m1.id),
    },
    unadopted,
    initializedByOperation: initialized,
    adoption,
    policyWriters,
    botWrites,
    memberEditsAfterTheBot: m1AfterBot,
    chosenPolicy: {
      create: m3.outcome,
      writes: m3Writes,
      holdings: await compare(
        {
          switchboard: sb.client,
          olivia: oliviaPeer.client,
          gus: gusPeer.client,
        },
        { M3: m3.id },
      ),
    },
    guestCreates: {
      create: g1.outcome,
      onSwitchboard: await holds(sb.client, g1.id),
      driveFileOnSwitchboard: await sb.client.read.drives
        .getNode(ws.driveId, g1.id)
        .then(() => "listed")
        .catch(
          (error: unknown) => `not listed: ${String(error).slice(0, 120)}`,
        ),
      gus: await syncView(gusPeer, g1.id),
    },
  };

  // 3. Roles on T1.
  const T1 = ws.ticketId;
  await run(sb.client, T1, [Spike.actions.setBotAddress({ address: bot })]);
  const roles: Record<string, string> = {
    "member field edit (INCREMENT 1)": await run(miaPeer.client, T1, [
      Spike.actions.increment({ by: 1 }),
    ]),
    "guest comment (ADD_ITEM c1)": await run(gusPeer.client, T1, [
      Spike.actions.addItem({ id: "c1", label: "a guest's comment" }),
    ]),
    "guest field edit (INCREMENT 10)": await run(gusPeer.client, T1, [
      Spike.actions.increment({ by: 10 }),
    ]),
  };
  await settle(sb, team, [T1], 30_000);
  roles["admin-only (RENAME_ITEM c1) by the admin"] = await run(
    adamPeer.client,
    T1,
    [Spike.actions.renameItem({ id: "c1", label: "redacted by the admin" })],
  );
  roles["admin-only (RENAME_ITEM c1) by a member"] = await run(
    miaPeer.client,
    T1,
    [Spike.actions.renameItem({ id: "c1", label: "renamed by a member" })],
  );
  roles["bot-only (BOT_STAMP) by a member"] = await run(miaPeer.client, T1, [
    Spike.actions.botStamp({ note: "member" }),
  ]);
  roles["bot-only (BOT_STAMP) by the bot"] = await run(sb.client, T1, [
    Spike.actions.botStamp({ note: "bot" }),
  ]);
  roles["member on a flags-off reactor, field edit (INCREMENT 1000)"] =
    await run(ritaPeer.client, T1, [Spike.actions.increment({ by: 1000 })]);
  await settle(sb, team, [T1, ws.workspaceDocId], 30_000);
  const forger = await peerOf(sb, forged(rita, adam), "rita-as-adam");
  await attach(forger, ws.driveId);
  await settle(sb, [...team, forger], [T1], 30_000);
  roles["forged signer (rita's key claiming adam) RENAME_ITEM c1"] = await run(
    forger.client,
    T1,
    [Spike.actions.renameItem({ id: "c1", label: "forged as the admin" })],
  );
  await settle(sb, [...team, forger], [T1], 30_000);
  const forgerView = {
    ...(await syncView(forger, T1)),
    holds: await holds(forger.client, T1),
  };
  await stopPeer(forger);
  const raw = {
    "guest executes RENAME_ITEM over /graphql/r execute":
      await executeOverGraphql(sb, gus, T1, OPS.adminOnly, {
        id: "c1",
        label: "renamed through execute by a guest",
      }),
    "guest executes BOT_STAMP over /graphql/r execute":
      await executeOverGraphql(sb, gus, T1, "BOT_STAMP", {
        note: "stamped through execute by a guest",
      }),
    "outsider executes INCREMENT over /graphql/r execute":
      await executeOverGraphql(sb, otto, T1, OPS.fieldEdit, { by: 9 }),
  };
  const predictions: Record<string, unknown> = {};
  for (const who of [gus, mia]) {
    predictions[who.name] = (
      await graphql(
        sb.graphqlUrl,
        `
          query ($d: String!, $c: [ActionCandidateInput!]!) {
            evaluateActions(documentIdOrSlug: $d, candidates: $c) {
              evaluations {
                decision
                reason
              }
            }
          }
        `,
        {
          d: T1,
          c: [
            { scope: "global", type: OPS.comment, input: {} },
            { scope: "global", type: OPS.fieldEdit, input: {} },
            { scope: "global", type: OPS.adminOnly, input: {} },
          ],
        },
        who,
      )
    ).data;
  }
  await settle(sb, team, [T1, ws.workspaceDocId], 30_000);
  out.roles = {
    outcomes: roles,
    forgerSide: forgerView,
    rawGraphqlExecute: raw,
    signersOnSwitchboard: {
      RENAME_ITEM: await signersOf(sb.client, T1, "RENAME_ITEM"),
      BOT_STAMP: await signersOf(sb.client, T1, "BOT_STAMP"),
      INCREMENT: await signersOf(sb.client, T1, "INCREMENT"),
    },
    predictions,
    holdings: await compare(
      {
        switchboard: sb.client,
        olivia: oliviaPeer.client,
        mia: miaPeer.client,
        gus: gusPeer.client,
        "rita-flags-off": ritaPeer.client,
      },
      { T1, workspace: ws.workspaceDocId },
    ),
    syncStatus: {
      rita: await syncView(ritaPeer, T1),
      mia: await syncView(miaPeer, T1),
    },
  };

  // 4. Membership changes.
  const membership: Record<string, unknown> = {};
  membership.addNina = {
    roster: await run(sb.client, ws.rosters.members, [
      groupActions.addMember({ address: nina.address }),
    ]),
    table: await service
      .grantPermission(ws.driveId, nina.address, "WRITE", bot)
      .then(() => "granted"),
  };
  const ninaPeer = await peerOf(sb, nina, "nina");
  membership.addNina = {
    ...(membership.addNina as object),
    attach: (await attach(ninaPeer, ws.driveId)).outcome,
  };
  team.push(ninaPeer);
  await settle(
    sb,
    team,
    [ws.driveId, T1, m1.id, m2.id, ws.workspaceDocId],
    60_000,
  );
  membership.ninaHolds = await compare(
    { nina: ninaPeer.client, switchboard: sb.client },
    { T1, M1: m1.id, M2: m2.id },
  );
  membership.ninaEdits = await run(ninaPeer.client, T1, [
    Spike.actions.increment({ by: 2 }),
  ]);

  membership.rexToGuest = {
    roster: await run(sb.client, ws.rosters.members, [
      groupActions.removeMember({ address: rex.address }),
    ]),
    guests: await run(sb.client, ws.rosters.guests, [
      groupActions.addMember({ address: rex.address }),
    ]),
  };
  await settle(sb, team, [ws.rosters.members, ws.rosters.guests, T1], 30_000);
  membership.rexAsGuest = {
    fieldEdit: await run(rexPeer.client, T1, [
      Spike.actions.increment({ by: 20 }),
    ]),
    comment: await run(rexPeer.client, T1, [
      Spike.actions.addItem({ id: "rex-1", label: "rex as a guest" }),
    ]),
  };
  await settle(sb, team, [T1], 30_000);

  // Removal while rex is offline; the roster changes before the table does.
  rexPeer.link.online = false;
  membership.removeRexFromRoster = await run(sb.client, ws.rosters.guests, [
    groupActions.removeMember({ address: rex.address }),
  ]);
  membership.rexCommentsOffline = await run(rexPeer.client, T1, [
    Spike.actions.addItem({ id: "rex-2", label: "rex offline, after removal" }),
  ]);
  rexPeer.link.online = true;
  await settle(sb, team, [ws.rosters.guests, T1], 30_000);
  membership.afterRexReconnects = {
    switchboard: (await signersOf(sb.client, T1, "ADD_ITEM")).filter(
      (entry) => entry.address === rex.address,
    ),
    rex: (await signersOf(rexPeer.client, T1, "ADD_ITEM")).filter(
      (entry) => entry.address === rex.address,
    ),
    rexSync: await syncView(rexPeer, T1),
  };
  // Then the roster sync revokes the table row.
  membership.revokeTable = await service
    .revokePermission(ws.driveId, rex.address)
    .then(() => "revoked");
  membership.miaEditsAfterRevoke = await run(miaPeer.client, T1, [
    Spike.actions.increment({ by: 1000 }),
  ]);
  await settle(
    sb,
    team.filter((peer) => peer !== rexPeer),
    [T1],
    30_000,
  );
  for (const remote of rexPeer.syncManager.list()) {
    rexPeer.syncManager.triggerPull(remote.meta.name);
  }
  await new Promise((resolve) => setTimeout(resolve, 3000));
  membership.rexAfterRevoke = {
    commentAttempt: await run(rexPeer.client, T1, [
      Spike.actions.addItem({
        id: "rex-3",
        label: "rex after the table revoke",
      }),
    ]),
    graphqlRead: await readOver(sb, rex, T1),
    reattach: (await attach(rexPeer, ws.driveId)).outcome,
    stillHolds: await compare(
      { rex: rexPeer.client, switchboard: sb.client },
      { T1, M1: m1.id },
    ),
    rexDeviceReadAsAnotherSubject: await holds(
      rexPeer.client,
      T1,
      olivia.address,
    ),
    sync: await syncView(rexPeer, T1),
  };
  // Removal the other way round: nina is offline while both the roster and
  // the table change, so her device never learns of it.
  ninaPeer.link.online = false;
  membership.removeNinaWhileOffline = {
    roster: await run(sb.client, ws.rosters.members, [
      groupActions.removeMember({ address: nina.address }),
    ]),
    table: await service
      .revokePermission(ws.driveId, nina.address)
      .then(() => "revoked"),
    ninaEditsOffline: await run(ninaPeer.client, T1, [
      Spike.actions.increment({ by: 50_000 }),
    ]),
  };
  ninaPeer.link.online = true;
  for (const remote of ninaPeer.syncManager.list()) {
    ninaPeer.syncManager.triggerPull(remote.meta.name);
  }
  await settle(
    sb,
    team.filter((peer) => peer !== rexPeer),
    [T1],
    30_000,
  );
  membership.ninaAfterReconnect = {
    nina: await holds(ninaPeer.client, T1),
    switchboard: await holds(sb.client, T1),
    sync: await syncView(ninaPeer, T1),
  };
  out.membership = membership;
  await stopPeer(rexPeer);
  team.splice(team.indexOf(rexPeer), 1);
  await stopPeer(ninaPeer);
  team.splice(team.indexOf(ninaPeer), 1);

  // 5. A restricted project.
  const project = await createRestrictedProject({
    sb,
    workspace: ws,
    roster: [olivia.address, adam.address],
  });
  const restricted: Record<string, unknown> = {
    adamAttaches: (await attach(adamPeer, project.driveId)).outcome,
    miaAttaches: (await attach(miaPeer, project.driveId)).outcome,
  };
  await settle(sb, [adamPeer], [project.driveId, project.docId], 30_000);
  restricted.adamEdits = await run(adamPeer.client, project.docId, [
    Spike.actions.increment({ by: 4 }),
  ]);
  restricted.adamAdminOnly = await run(adamPeer.client, project.docId, [
    Spike.actions.addItem({ id: "p1", label: "p1" }),
    Spike.actions.renameItem({ id: "p1", label: "renamed by the admin" }),
  ]);
  await settle(sb, [adamPeer], [project.docId], 30_000);
  restricted.holdings = await compare(
    { switchboard: sb.client, adam: adamPeer.client, mia: miaPeer.client },
    { projectDoc: project.docId, projectRoster: project.rosterId },
  );
  restricted.miaGraphqlReads = {
    drive: await readOver(sb, mia, project.driveId),
    doc: await readOver(sb, mia, project.docId),
  };
  restricted.miaSync = await syncView(miaPeer, project.driveId);
  out.restricted = restricted;

  // The same route on a roster: a guest adds an outsider to the owners.
  const ownersBefore = (await holds(sb.client, ws.rosters.owners)).members;
  out.guestAddsOwnerOverGraphql = {
    outcome: await executeOverGraphql(
      sb,
      gus,
      ws.rosters.owners,
      "ADD_MEMBER",
      {
        address: otto.address,
      },
    ),
    ownersBefore,
    ownersAfter: (await holds(sb.client, ws.rosters.owners)).members,
    signedBy: (await signersOf(sb.client, ws.rosters.owners, "ADD_MEMBER")).map(
      (entry) => `${entry.app}: ${JSON.stringify(entry.input)}`,
    ),
  };

  // The reactor subgraph's other write route: a guest deletes M2.
  const deleted = await graphql(
    sb.graphqlUrl,
    `
      mutation ($id: String!) {
        deleteDocument(idOrSlug: $id)
      }
    `,
    { id: m2.id },
    gus,
  );
  await settle(sb, team, [ws.driveId], 20_000);
  const deleteOps = await sb.client.read
    .getOperations(m2.id, { scopes: ["document"] }, undefined, {
      cursor: "",
      limit: 50,
    })
    .catch(() => ({ results: [] }));
  out.guestDeletesOverGraphql = {
    outcome:
      deleted.errors.length > 0
        ? `refused: ${deleted.errors[0]}`
        : `accepted: ${JSON.stringify(deleted.data)}`,
    deleteSignedBy: deleteOps.results
      .filter((operation) => operation.action.type === "DELETE_DOCUMENT")
      .map((operation) => operation.action.context?.signer?.app?.name ?? null),
    oliviaStillHasM2: (await holds(oliviaPeer.client, m2.id)).present,
  };
  return out;
}

// ---------------------------------------------------------------------------
// Run B, the alternative: 14 §3 as written (defaultProtection on), and
// documents created through a bot mutation instead of by a member's Connect.
// ---------------------------------------------------------------------------
async function alternative() {
  const auth = hostedAuth(true);
  const sb = await startTestSwitchboard({
    renown,
    signInAs: "q38-bot",
    auth,
    package: { documentModels: SPIKE_MODEL, subgraphs: SUBGRAPHS },
  });
  live.switchboards.push(sb);
  const bot = sb.identity.address ?? "";
  const ws = await createWorkspace({
    sb,
    name: "acme-b",
    owners: [olivia.address],
    members: [mia.address],
    guests: [gus.address],
    admit: [olivia.address, mia.address, gus.address],
    outsider: otto,
    protectExplicitly: false,
  });
  await run(sb.client, ws.ticketId, [Spike.actions.increment({ by: 3 })]);
  const miaPeer = await peerOf(sb, mia, "mia-b");
  const gusPeer = await peerOf(sb, gus, "gus-b");
  await attach(miaPeer, ws.driveId);
  await attach(gusPeer, ws.driveId);
  await settle(sb, [miaPeer, gusPeer], [ws.driveId, ws.ticketId], 60_000);
  const out: Record<string, unknown> = {
    settings: { ...auth, admins: ["the operator"] },
    creationSteps: ws.steps.map((step) => `${step.step}: ${step.outcome}`),
    contentReachesMembers: await compare(
      { switchboard: sb.client, mia: miaPeer.client, gus: gusPeer.client },
      { T1: ws.ticketId, members: ws.rosters.members },
    ),
  };
  const fromConnect = await addTo(
    miaPeer.client,
    ws.driveId,
    await draft(
      miaPeer.client,
      Spike.documentModel.global.id,
      "by mia's Connect",
      documentPolicy(ws.rosters, bot),
    ),
  );
  await settle(sb, [miaPeer, gusPeer], [ws.driveId, fromConnect.id], 20_000);
  out.memberConnectCreates = {
    local: fromConnect.outcome,
    onSwitchboard: (await holds(sb.client, fromConnect.id)).present,
    mia: await syncView(miaPeer, fromConnect.id),
  };
  const mutation = `mutation ($d: String!, $n: String!, $r: String!, $a: String!) { q38CreateDocument(driveId: $d, name: $n, rosters: $r, authAdmin: $a) }`;
  const created = await graphql(
    sb.graphqlUrl,
    mutation,
    {
      d: ws.driveId,
      n: "by the bot mutation",
      r: JSON.stringify(ws.rosters),
      a: bot,
    },
    mia,
  );
  const createdId =
    (created.data as { q38CreateDocument?: string } | null)
      ?.q38CreateDocument ?? "";
  await settle(sb, [miaPeer, gusPeer], [ws.driveId, createdId], 30_000);
  const edit = await run(miaPeer.client, createdId, [
    Spike.actions.increment({ by: 6 }),
  ]);
  const editOnT1 = await run(miaPeer.client, ws.ticketId, [
    Spike.actions.increment({ by: 2 }),
  ]);
  await settle(sb, [miaPeer, gusPeer], [createdId, ws.ticketId], 30_000);
  let offlineCall: string;
  try {
    await miaPeer.link.fetch(`${sb.graphqlUrl}`, { method: "POST" });
    offlineCall = "reached";
  } catch {
    offlineCall = "not reached";
  }
  miaPeer.link.online = false;
  try {
    await miaPeer.link.fetch(`${sb.graphqlUrl}`, { method: "POST" });
  } catch (error) {
    offlineCall = `offline: ${error instanceof Error ? error.message : String(error)}`;
  }
  miaPeer.link.online = true;
  out.botMutationCreates = {
    mutation:
      created.errors.length > 0 ? `refused: ${created.errors[0]}` : "stored",
    memberEdits: edit,
    memberEditsT1: editOnT1,
    holdings: await compare(
      { switchboard: sb.client, mia: miaPeer.client, gus: gusPeer.client },
      { created: createdId, T1: ws.ticketId },
    ),
    miaSync: {
      created: await syncView(miaPeer, createdId),
      T1: await syncView(miaPeer, ws.ticketId),
      refusedDocument: await syncView(miaPeer, fromConnect.id),
    },
    guestCallsMutation: await graphql(
      sb.graphqlUrl,
      mutation,
      { d: ws.driveId, n: "by a guest", r: JSON.stringify(ws.rosters), a: bot },
      gus,
    ).then((result) =>
      result.errors.length > 0 ? `refused: ${result.errors[0]}` : "stored",
    ),
    whileOffline: offlineCall,
  };
  out.rawGraphqlExecute = {
    "guest executes RENAME_ITEM over /graphql/r execute":
      await executeOverGraphql(sb, gus, ws.ticketId, OPS.adminOnly, {
        id: "none",
        label: "x",
      }),
    signers: await signersOf(sb.client, ws.ticketId, OPS.adminOnly),
  };
  return out;
}

// ---------------------------------------------------------------------------
// Run C: a workspace born on a solo desktop, shared later.
// ---------------------------------------------------------------------------
async function soloThenShared() {
  const desktopAuth = {
    enabled: true,
    resolveIdentity: true,
    admins: [solo.address],
    documentPermissions: { enabled: true },
    defaultProtection: true,
    requireAuthenticatedCaller: true,
  };
  const desktop = await startTestSwitchboard({
    renown,
    signInAs: "q38-solo",
    auth: desktopAuth,
    package: { documentModels: SPIKE_MODEL },
  });
  live.switchboards.push(desktop);
  const desktopBot = desktop.identity.address ?? "";
  const out: Record<string, unknown> = {
    desktopSettings: { ...desktopAuth, admins: ["the solo user"] },
    desktopBotAddressIsTheUser: desktopBot === solo.address,
  };
  const ws = await createWorkspace({
    sb: desktop,
    name: "solo",
    owners: [solo.address],
    admit: [],
    protectExplicitly: false,
  });
  const groupActions = groupActionsOf(await groupModule(desktop));
  const soloPeer = await peerOf(desktop, solo, "solo");
  await attach(soloPeer, ws.driveId);
  await settle(desktop, [soloPeer], [ws.driveId, ws.ticketId], 60_000);
  const s1 = await addTo(
    soloPeer.client,
    ws.driveId,
    await draft(
      soloPeer.client,
      Spike.documentModel.global.id,
      "S1 by the solo user",
      documentPolicy(ws.rosters, desktopBot),
    ),
  );
  // A control: a document whose policy names the bot by address only.
  const addressOnly: Grant[] = [
    grant("owner-reads", { group: ws.rosters.owners }, { can: "read" }),
    grant(
      "owner-edits",
      { group: ws.rosters.owners },
      { can: "execute", scope: "global" },
    ),
    grant("bot-by-address", { address: desktopBot }, { can: "execute" }),
  ];
  const c1 = await addTo(
    soloPeer.client,
    ws.driveId,
    await draft(
      soloPeer.client,
      Spike.documentModel.global.id,
      "C1, bot named by address",
      { version: 1, grants: addressOnly },
    ),
  );
  await settle(desktop, [soloPeer], [ws.driveId, s1.id, c1.id], 30_000);
  const soloAdoption = [
    await adopt(desktop.client, s1.id, documentPolicy(ws.rosters, desktopBot)),
    await adopt(desktop.client, c1.id, { version: 1, grants: addressOnly }),
  ];
  await run(soloPeer.client, s1.id, [Spike.actions.increment({ by: 1 })]);
  await settle(desktop, [soloPeer], [ws.driveId, s1.id, c1.id], 30_000);
  out.soloCreates = {
    S1: s1.outcome,
    C1: c1.outcome,
    adoption: soloAdoption,
    desktop: await holds(desktop.client, s1.id),
  };

  // C1. Share on the desktop itself: no document changes, one roster entry
  // and one table row.
  const friendOnDesktop = await peerOf(desktop, friend, "friend-desktop");
  const shareOnDesktop: Record<string, unknown> = {
    roster: await run(desktop.client, ws.rosters.members, [
      groupActions.addMember({ address: friend.address }),
    ]),
    table: await permissionService(desktop)
      .grantPermission(ws.driveId, friend.address, "WRITE", desktopBot)
      .then(() => "granted"),
    attach: (await attach(friendOnDesktop, ws.driveId)).outcome,
  };
  await settle(
    desktop,
    [soloPeer, friendOnDesktop],
    [ws.driveId, s1.id, ws.ticketId],
    60_000,
  );
  shareOnDesktop.friendHolds = await compare(
    { friend: friendOnDesktop.client },
    { S1: s1.id, T1: ws.ticketId, C1: c1.id },
  );
  shareOnDesktop.friendEdits = await run(friendOnDesktop.client, s1.id, [
    Spike.actions.increment({ by: 10 }),
  ]);
  const fc = await addTo(
    friendOnDesktop.client,
    ws.driveId,
    await draft(
      friendOnDesktop.client,
      Spike.documentModel.global.id,
      "by the friend on the desktop",
      documentPolicy(ws.rosters, desktopBot),
    ),
  );
  await settle(
    desktop,
    [soloPeer, friendOnDesktop],
    [ws.driveId, s1.id, fc.id],
    20_000,
  );
  shareOnDesktop.friendCreates = {
    local: fc.outcome,
    onDesktop: (await holds(desktop.client, fc.id)).present,
    friend: await syncView(friendOnDesktop, fc.id),
  };
  out.shareOnDesktop = shareOnDesktop;
  await stopPeer(friendOnDesktop);

  // C2. Move to a hosted owner with a bot of its own and defaultProtection off.
  const hosted = await startTestSwitchboard({
    renown,
    signInAs: "q38-hosted-bot",
    auth: hostedAuth(false),
    package: { documentModels: SPIKE_MODEL },
  });
  live.switchboards.push(hosted);
  const hostedBot = hosted.identity.address ?? "";
  const move: Record<string, unknown> = {
    hostedSettings: { ...hostedAuth(false), admins: ["the operator"] },
  };
  // Before the move the founding bot puts the hosted bot in the bots roster
  // and in each roster's own policy. No other document changes.
  move.botsRoster = await run(desktop.client, ws.rosters.bots, [
    groupActions.addMember({ address: hostedBot }),
  ]);
  const rosterPolicies: Record<string, string> = {};
  move.rosterPolicies = rosterPolicies;
  for (const [label, id] of Object.entries(ws.rosters)) {
    rosterPolicies[label] = await run(desktop.client, id, [
      setGrant({
        grant: grant("bot-hosted", { address: hostedBot }, { can: "execute" }),
      }),
    ]);
  }
  await settle(desktop, [soloPeer], Object.values(ws.rosters), 30_000);
  const hostedService = permissionService(hosted);
  await hostedService.setDocumentProtection(ws.driveId, true);
  await hostedService.grantPermission(
    ws.driveId,
    solo.address,
    "WRITE",
    operator.address,
  );
  // The hosted Switchboard's own sync remotes send no bearer token, so it
  // can't pull from an authenticating desktop. The owner's Connect carries
  // the drive instead: it adds a second remote for the drive, on the cloud.
  const remote = `solo-to-hosted-${ws.driveId}`;
  let bridge = "added";
  try {
    await soloPeer.syncManager.add(
      remote,
      DriveCollectionId.forDrive(ws.driveId),
      {
        type: "gql",
        parameters: {
          url: hosted.graphqlUrl,
          fetchFn: soloPeer.link.fetch,
          retryBaseDelayMs: 50,
          retryMaxDelayMs: 250,
        },
      },
      undefined,
      { pollBehavior: PollBehavior.Manual },
    );
  } catch (error) {
    bridge = `refused: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`;
  }
  await settle(hosted, [soloPeer], [ws.driveId, s1.id, ws.ticketId], 60_000);
  move.bridge = bridge;
  move.hostedHolds = await compare(
    { hosted: hosted.client, desktop: desktop.client },
    {
      drive: ws.driveId,
      S1: s1.id,
      T1: ws.ticketId,
      members: ws.rosters.members,
      C1: c1.id,
    },
  );
  move.hostedBotWrites = {
    "S1 INCREMENT": await run(hosted.client, s1.id, [
      Spike.actions.increment({ by: 100 }),
    ]),
    "S1 SET_BOT_ADDRESS + BOT_STAMP": await run(hosted.client, s1.id, [
      Spike.actions.setBotAddress({ address: hostedBot }),
      Spike.actions.botStamp({ note: "stamped by the hosted bot" }),
    ]),
    "C1 INCREMENT (bot named by address only)": await run(
      hosted.client,
      c1.id,
      [Spike.actions.increment({ by: 100 })],
    ),
    "members roster ADD_MEMBER of a new address": await run(
      hosted.client,
      ws.rosters.members,
      [
        groupActions.addMember({
          address: "0x0000000000000000000000000000000000000001",
        }),
      ],
    ),
  };
  await hostedService.grantPermission(
    ws.driveId,
    friend.address,
    "WRITE",
    hostedBot,
  );
  const friendPeer = await peerOf(hosted, friend, "friend-hosted");
  move.friendAttaches = (await attach(friendPeer, ws.driveId)).outcome;
  await settle(
    hosted,
    [soloPeer, friendPeer],
    [ws.driveId, s1.id, ws.ticketId],
    60_000,
  );
  move.friendEdits = await run(friendPeer.client, s1.id, [
    Spike.actions.increment({ by: 1000 }),
  ]);
  const fh = await addTo(
    friendPeer.client,
    ws.driveId,
    await draft(
      friendPeer.client,
      Spike.documentModel.global.id,
      "by the friend on the hosted owner",
      documentPolicy(ws.rosters, hostedBot),
    ),
  );
  await settle(
    hosted,
    [soloPeer, friendPeer],
    [ws.driveId, s1.id, fh.id],
    60_000,
  );
  await settle(desktop, [soloPeer], [ws.driveId, s1.id, fh.id], 30_000);
  move.friendCreates = {
    outcome: fh.outcome,
    adoption: await adopt(
      hosted.client,
      fh.id,
      documentPolicy(ws.rosters, hostedBot),
    ),
  };
  await settle(hosted, [soloPeer, friendPeer], [fh.id], 30_000);
  move.afterSharing = await compare(
    {
      hosted: hosted.client,
      desktop: desktop.client,
      solo: soloPeer.client,
      friend: friendPeer.client,
    },
    { S1: s1.id, friendsDocument: fh.id, members: ws.rosters.members },
  );
  move.soloSync = { desktop: await syncView(soloPeer, s1.id) };
  out.move = move;
  void GROUP_TYPE;
  return out;
}

try {
  if (!ONLY || ONLY === "recipe") {
    report.recipe = await recipe();
    await stopAll();
  }
  if (!ONLY || ONLY === "alternative") {
    report.alternative = await alternative();
    await stopAll();
  }
  if (!ONLY || ONLY === "solo") {
    report.solo = await soloThenShared();
    await stopAll();
  }
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await stopAll();
  await renown.stop().catch(() => undefined);
}
const file = ONLY
  ? `spikes/q38/last-run-${ONLY}.json`
  : "spikes/q38/last-run.json";
console.log(writeReport(file, report));
process.exit(0);
