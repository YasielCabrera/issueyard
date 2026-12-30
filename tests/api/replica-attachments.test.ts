/** @module-tag slow */
// Q35 fallback (13, 02 "Attachments"): a desktop Switchboard that replicates
// a workspace forwards its `/attachments` routes to the owner, as the caller,
// so the bytes are stored once, on the owner. The desktop is a real
// Switchboard with the replica reactor, the guard and Switchboard's
// attachments plugin; `attachReplica` adds the remote. Replication across
// processes is tests/topology/replica-attachments.test.ts.
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import attachmentGuard from "../../hosts/switchboard/plugins/attachment-guard.js";
import { download, hashOf, reserve, upload } from "../harness/attachments.js";
import { REPLICA_PLUGIN, replicaPlugin } from "../harness/device/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  freshDataDir,
  HOSTED_AUTH,
  PROJECT_PACKAGE,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";
import {
  startTracker,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import { scopedAttachments } from "../../ui/lib/attachment-client.js";
import { ATTACH, DETACH, callIndex } from "./replica-support.js";

let owner: Tracker;
let desktop: TestSwitchboard;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;

const BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
]);

const attachIssue = (name: string, bytes: Uint8Array) =>
  owner.createIssue(workspace, projectId, name, [
    Issue.actions.addAttachment({
      id: randomUUID(),
      ref: `attachment://v1:${hashOf(bytes)}`,
      name,
      mimeType: "image/png",
      sizeBytes: bytes.length,
      at: new Date().toISOString(),
    }),
  ]);

const setReplica = (ownerUrl: string, driveId = workspace.driveId) =>
  callIndex(desktop, alice, ATTACH, { ownerUrl, driveId });

beforeAll(async () => {
  owner = await startTracker({
    plugins: {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
    },
  });
  alice = await owner.identity("alice");
  workspace = await owner.createWorkspace(alice, "files");
  projectId = await owner.createProject(alice, workspace, "FL");
  desktop = await startTestSwitchboard({
    renown: owner.renown,
    signInAs: "alice",
    dataDir: freshDataDir("desktop-attachments"),
    package: PROJECT_PACKAGE,
    auth: { ...HOSTED_AUTH, admins: [alice.address] },
    plugins: {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
      [REPLICA_PLUGIN]: await replicaPlugin(),
    },
  });
}, 300_000);

afterAll(async () => {
  await desktop?.stop();
  await owner?.stop();
});

describe("attachments on a replica", () => {
  it("stores the bytes on the owner when they are attached on the desktop, and reads them back on both", async () => {
    expect((await setReplica(owner.switchboard.url)).errors).toBeUndefined();
    const issueId = await attachIssue("through the replica", BYTES);

    const reserved = await reserve(desktop.url, alice, BYTES, {
      mimeType: "image/png",
      fileName: "pixel.png",
    });
    expect(reserved.status).toBe(201);
    const { reservationId } = (await reserved.json()) as {
      reservationId: string;
    };
    expect(
      (await upload(desktop.url, alice, reservationId, BYTES)).status,
    ).toBe(200);

    for (const base of [owner.switchboard.url, desktop.url]) {
      const answer = await download(base, alice, BYTES, issueId);
      expect(answer.status).toBe(200);
      expect(new Uint8Array(await answer.arrayBuffer())).toEqual(BYTES);
    }
  }, 120_000);

  it("round-trips the selected drive's SDK requests and stops serving them when disconnected", async () => {
    expect((await setReplica(owner.switchboard.url)).errors).toBeUndefined();
    const bytes = new Uint8Array([...BYTES, 1]);
    const documentId = await attachIssue("scoped.png", bytes);
    const file = new File([bytes], "scoped.png", { type: "image/png" });
    const client = scopedAttachments(
      owner.switchboard.url,
      desktop.url,
      workspace.driveId,
      () => alice.bearerToken(),
    );
    const preprocessed = await client.preprocess(file, { documentId });
    await client.upload({ preprocessed });
    const downloadBlob = () =>
      client.downloadBlob({ documentId, ref: preprocessed.ref });
    const { blob } = await downloadBlob();
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
    expect(
      (await callIndex(desktop, alice, DETACH, { driveId: workspace.driveId }))
        .errors,
    ).toBeUndefined();
    await expect(downloadBlob()).rejects.toThrow();
    expect(
      (await download(owner.switchboard.url, alice, bytes, documentId)).status,
    ).toBe(200);
  }, 120000);
});
