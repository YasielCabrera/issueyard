/** @module-tag slow */
// 03 "Schema evolution", 02 "Versioning", 15 "Upgrades and version skew":
// every model upgrades from v1 to a v2 that adds an optional field. The v2 is
// a test fixture derived from the shipped v1 (tests/fixtures/upgrade-v2); no
// v2 ships. Peers that run only the shipped v1 never apply a v2 document, and
// the tests record how each refuses it.
import { PGlite } from "@electric-sql/pglite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PHDocument } from "document-model";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("document-model", async (original) =>
  (await import("../fixtures/upgrade-v2/capture.js")).captureDefinitions(
    await original(),
  ),
);

import * as shipped from "../../document-models/index.js";
import { RenownDouble } from "../harness/renown/index.js";
import { REPO_ROOT } from "../harness/switchboard/index.js";
import { until } from "../harness/tracker/index.js";
import {
  readOperations,
  startClientPeer,
  startTwoReactors,
  type ClientPeer,
  type TwoReactors,
} from "../harness/two-reactors/index.js";
import {
  upgradeCases,
  type UpgradeCase,
} from "../fixtures/upgrade-v2/cases.js";
import { PROBE, deriveV2Family } from "../fixtures/upgrade-v2/index.js";

// Authorization is not what these tests are about: no grants, no policy.
const FLAGS = {
  documentDecisions: false,
  authEnforcement: false,
  authGroups: false,
  authConditions: false,
};
const UNREACHABLE = { graphqlUrl: "http://127.0.0.1:1/graphql" };

type Actions = Record<string, (input: unknown) => never>;
const V1_MODULES = [
  shipped.AccountV1,
  shipped.DashboardV1,
  shipped.InitiativeV1,
  shipped.PlanV1,
  shipped.ProjectV1,
  shipped.TicketV1,
  shipped.ViewV1,
  shipped.WorkspaceV1,
];
const actionsOf = (documentType: string) =>
  V1_MODULES.find((module) => module.documentModel.global.id === documentType)!
    .actions as unknown as Actions;

const globalOf = (document: PHDocument) =>
  (document.state as unknown as { global: Record<string, unknown> }).global;
const versionOf = (document: PHDocument) =>
  (document.state as unknown as { document: { version: number } }).document
    .version;

function withoutProbe(global: Record<string, unknown>) {
  const { [PROBE]: _probe, ...rest } = global;
  return rest;
}

async function execute(
  peer: Pick<ClientPeer, "client">,
  documentId: string,
  creator: Actions[string],
  input: unknown,
) {
  const handle = await peer.client.write.execute(documentId, "main", [
    creator(input),
  ]);
  await handle.written;
}

async function writeV1History(
  peer: Pick<ClientPeer, "client">,
  documentId: string,
  testCase: UpgradeCase,
) {
  const actions = actionsOf(testCase.documentType);
  await execute(peer, documentId, actions[testCase.init[0]], testCase.init[1]);
  await execute(peer, documentId, actions[testCase.next[0]], testCase.next[1]);
}

const families = upgradeCases.map((testCase) =>
  deriveV2Family(testCase.documentType),
);
const v2Models = () => families.flatMap((family) => family.modules);
const v2Manifests = () => families.map((family) => family.upgradeManifest);

describe("a peer that upgrades to v2 and a Switchboard that runs v1 only", () => {
  let renown: RenownDouble | undefined;
  let pair: TwoReactors | undefined;
  let driveId: string;
  const documents = new Map<string, string>();
  const before = new Map<string, Record<string, unknown>>();

  beforeAll(async () => {
    const double = await RenownDouble.start();
    renown = double;
    const started = await startTwoReactors({
      renown: double,
      user: await double.identity("alice", "user"),
      documentModels: v2Models(),
      featureFlags: FLAGS,
      configureReactor: (builder) =>
        builder.withUpgradeManifests(v2Manifests()),
      switchboard: {
        signInAs: "upgrade-bot",
        package: { documentModels: `${REPO_ROOT}/document-models/index.ts` },
      },
    });
    pair = started;
    const drive = await started.switchboard.client.write.drives.create({
      global: { name: "upgrades" },
      slug: "upgrades",
    });
    await drive.readable;
    driveId = drive.documentId;
    await started.peer.attachDrive(driveId);
    await started.settle([driveId]);

    for (const testCase of upgradeCases) {
      const draft = await started.peer.client.read.newDocument(
        testCase.documentType,
        { documentModelVersion: 1 },
      );
      const added = await started.peer.client.write.drives.addFile(
        driveId,
        draft,
      );
      await added.readable;
      documents.set(testCase.documentType, added.documentId);
      await writeV1History(started.peer, added.documentId, testCase);
    }
    await started.settle([driveId, ...documents.values()]);

    for (const [type, id] of documents) {
      const document = await started.peer.client.read.get(id);
      expect(versionOf(document)).toBe(1);
      before.set(type, globalOf(document));
      await started.peer.client.write.upgradeDocument(id, 2);
    }
    // The Switchboard never settles: it refuses the upgrade, and the
    // sender keeps offering it.
    await until(
      async () =>
        Promise.all(
          [...documents.values()].map(
            async (id) =>
              (await started.observe(id)).switchboard.deadLetters.length,
          ),
        ),
      (counts) => counts.every((count) => count > 0),
      60_000,
    );
  }, 300_000);

  afterAll(async () => {
    await pair?.stop();
    await renown?.stop();
  });

  // AC 03-3
  it.each(upgradeCases)(
    "upgrades a $documentType document to v2 and keeps every v1 field",
    async (testCase) => {
      const id = documents.get(testCase.documentType)!;
      const upgraded = await pair!.peer.client.read.get(id);
      expect(versionOf(upgraded)).toBe(2);
      expect(globalOf(upgraded)[PROBE]).toBeNull();
      expect(withoutProbe(globalOf(upgraded))).toStrictEqual(
        before.get(testCase.documentType),
      );
      const history = (await readOperations(pair!.peer.client, id)).map(
        (operation) => operation.type,
      );
      expect(history).toHaveLength(2);
      const upgrades = await readOperations(pair!.peer.client, id, "document");
      expect(upgrades.map((operation) => operation.type)).toContain(
        "UPGRADE_DOCUMENT",
      );
    },
  );

  // AC 03-3
  it.each(upgradeCases)(
    "leaves a $documentType document at v1 on a Switchboard that has no v2",
    async (testCase) => {
      const id = documents.get(testCase.documentType)!;
      const hub = (await pair!.observe(id)).switchboard;
      const document = await pair!.switchboard.client.read.get(id);
      expect(versionOf(document)).toBe(1);
      expect(PROBE in globalOf(document)).toBe(false);
      expect(hub.operations.map((operation) => operation.type)).toHaveLength(2);
      expect(hub.syncStatus).toBe("ERROR");
      expect(hub.deadLetters.map((letter) => letter.errorMessage)).toContain(
        `Failed to apply operations: Missing upgrade transition for ${testCase.documentType}: v1 to v2`,
      );
    },
  );
});

describe("a store that holds v2 documents", () => {
  let renown: RenownDouble | undefined;
  let storeDir: string | undefined;
  const documents = new Map<string, string>();
  const upgraded = new Map<string, Record<string, unknown>>();
  const replayed = new Map<string, Record<string, unknown>>();
  type Refusal = {
    version: number;
    revisionBefore: number;
    writeError: { name: string; message: string };
    revisionAfter: number;
  };
  const refusals = new Map<string, Refusal>();
  let v1OnlyBooted = false;

  beforeAll(async () => {
    const double = await RenownDouble.start();
    renown = double;
    const alice = await double.identity("alice", "user");
    const dir = mkdtempSync(join(tmpdir(), "tl-upgrades-"));
    storeDir = dir;
    const openStore = (models: object[], manifests: unknown[]) =>
      startClientPeer({
        name: "store",
        identity: alice,
        renown: double,
        switchboard: UNREACHABLE,
        documentModels: models,
        featureFlags: FLAGS,
        configureReactor: (builder) => {
          builder.withUpgradeManifests(manifests as never);
          builder.withUnsupportedStoredDocuments("refuse");
          builder.withGroupCommitPGlite({
            pg: new PGlite(dir),
            onUnrecoverable: (cause) => {
              throw cause;
            },
          });
        },
      });

    const first = await openStore(v2Models(), v2Manifests());
    for (const testCase of upgradeCases) {
      const created = await first.client.write.createEmpty(
        testCase.documentType,
        { documentModelVersion: 1 },
      );
      documents.set(testCase.documentType, created.documentId);
      await writeV1History(first, created.documentId, testCase);
      await first.client.write.upgradeDocument(created.documentId, 2);
      upgraded.set(
        testCase.documentType,
        globalOf(await first.client.read.get(created.documentId)),
      );
    }
    await first.stop();

    // A fresh reactor starts with an empty write cache, so its first write
    // rebuilds each document from its stored log, from the initial state.
    const second = await openStore(v2Models(), v2Manifests());
    for (const testCase of upgradeCases) {
      const id = documents.get(testCase.documentType)!;
      const actions = actionsOf(testCase.documentType);
      await execute(second, id, actions[testCase.after[0]], testCase.after[1]);
      replayed.set(
        testCase.documentType,
        globalOf(await second.client.read.get(id)),
      );
    }
    await second.stop();

    const v1Only = await openStore(V1_MODULES, shipped.upgradeManifests);
    v1OnlyBooted = true;
    for (const testCase of upgradeCases) {
      const id = documents.get(testCase.documentType)!;
      const actions = actionsOf(testCase.documentType);
      const read = await v1Only.client.read.get(id);
      const revisionBefore = read.header.revision.global;
      let writeError: Refusal["writeError"] = { name: "", message: "" };
      try {
        await execute(
          v1Only,
          id,
          actions[testCase.after[0]],
          testCase.after[1],
        );
      } catch (error) {
        const { name, message } = error as Error;
        writeError = { name, message };
      }
      const reread = await v1Only.client.read.get(id);
      refusals.set(testCase.documentType, {
        version: versionOf(read),
        revisionBefore,
        writeError,
        revisionAfter: reread.header.revision.global,
      });
    }
    await v1Only.stop();
  }, 300_000);

  afterAll(async () => {
    await renown?.stop();
    if (storeDir) rmSync(storeDir, { recursive: true, force: true });
  });

  // AC 03-3
  it.each(upgradeCases)(
    "replays a $documentType document from its initial state across the upgrade",
    (testCase) => {
      const before = withoutProbe(upgraded.get(testCase.documentType)!);
      const after = replayed.get(testCase.documentType)!;
      expect(after[PROBE]).toBeNull();
      const changed = Object.keys(before).filter(
        (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
      );
      expect(changed.length).toBeGreaterThan(0);
      expect(changed.every((key) => testCase.touches.includes(key))).toBe(true);
    },
  );

  // AC 03-3
  it.each(upgradeCases)(
    "never applies a write to a $documentType v2 document on a v1-only reactor",
    (testCase) => {
      // `unsupportedStoredDocuments: "refuse"` covers protocol versions, not
      // model versions: the reactor boots and reads the stored v2 snapshot.
      expect(v1OnlyBooted).toBe(true);
      const refusal = refusals.get(testCase.documentType)!;
      expect(refusal.version).toBe(2);
      expect(refusal.writeError.name).toBe("JobFailedError");
      expect(refusal.writeError.message).toContain(
        `Missing upgrade transition for ${testCase.documentType}: v1 to v2`,
      );
      expect(refusal.revisionAfter).toBe(refusal.revisionBefore);
    },
  );
});
