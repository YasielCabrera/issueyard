// The attachment service an issue uses, on a Switchboard with the hosted
// plugin order: attachment-guard, then Switchboard's attachments plugin.
// Bytes follow the documented order (05 "Attachments"): the issue records
// ADD_ATTACHMENT, then the client reserves and uploads.
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectRejected } from "../../document-models/shared/testing.js";
import { Issue } from "../../document-models/issue/index.js";
import { Plan } from "../../document-models/plan/index.js";
import { planPolicy } from "../../document-models/plan/policy.js";
import {
  actions,
  apply,
  created,
  reducer,
} from "../../document-models/issue/v1/tests/helpers.js";
import attachmentGuard, {
  BODY_CAP,
  DOWNLOAD_CSP,
} from "../../hosts/switchboard/plugins/attachment-guard.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let mallory: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
]);
const HTML = new TextEncoder().encode("<html><script>alert(1)</script></html>");
const PAGE = new TextEncoder().encode(
  "<!doctype html><h1>Report</h1><script>parent.x = 1</script>",
);
const SVG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);
const SVG_AS_PNG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(2)"></svg>',
);

const hashOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

async function authed(caller: TestIdentity) {
  return { authorization: `Bearer ${await caller.bearerToken()}` };
}

async function reserve(
  caller: TestIdentity,
  bytes: Uint8Array,
  mimeType: string,
  fileName: string,
  sizeBytes = bytes.length,
) {
  return fetch(`${tracker.switchboard.url}/attachments/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await authed(caller)) },
    body: JSON.stringify({
      mimeType,
      fileName,
      clientHash: hashOf(bytes),
      sizeBytes,
    }),
  });
}

/** Records the attachment on a new issue, then uploads its bytes. */
async function attach(bytes: Uint8Array, mimeType: string, name: string) {
  const issueId = await tracker.createIssue(workspace, projectId, name, [
    Issue.actions.addAttachment({
      id: randomUUID(),
      ref: `attachment://v1:${hashOf(bytes)}`,
      name,
      mimeType,
      sizeBytes: bytes.length,
      at: new Date().toISOString(),
    }),
  ]);
  const reserved = await reserve(alice, bytes, mimeType, name);
  expect(reserved.status).toBe(201);
  const { reservationId } = (await reserved.json()) as {
    reservationId: string;
  };
  const uploaded = await fetch(
    `${tracker.switchboard.url}/attachments/reservations/${reservationId}`,
    {
      method: "PUT",
      headers: {
        "content-type": "application/octet-stream",
        ...(await authed(alice)),
      },
      body: bytes as Uint8Array<ArrayBuffer>,
    },
  );
  expect(uploaded.status).toBe(200);
  return issueId;
}

async function download(
  issueId: string,
  bytes: Uint8Array,
  caller: TestIdentity,
) {
  return fetch(
    `${tracker.switchboard.url}/attachments/${hashOf(bytes)}?documentId=${issueId}`,
    { headers: await authed(caller) },
  );
}

beforeAll(async () => {
  tracker = await startTracker({
    plugins: {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
    },
  });
  alice = await tracker.identity("alice");
  mallory = await tracker.identity("mallory");
  workspace = await tracker.createWorkspace(alice, "files");
  projectId = await tracker.createProject(alice, workspace, "FS");
}, 120_000);

afterAll(async () => {
  await tracker?.stop();
});

describe("attachment service", () => {
  // AC 05-29
  it("refuses an empty, an oversized and a 101st attachment, a reservation over its type's limit and a body over the cap", async () => {
    const add = (n: number, sizeBytes: number, mimeType = "image/png") =>
      actions.addAttachment({
        id: `att-${n}`,
        ref: `attachment://v1:${n.toString(16).padStart(64, "0")}`,
        name: `file-${n}`,
        mimeType,
        sizeBytes,
        at: new Date().toISOString(),
      });
    expectRejected(reducer, created(), add(1, 0), "AttachmentEmpty");
    expectRejected(
      reducer,
      created(),
      add(1, 10 * 1024 * 1024 + 1),
      "AttachmentTooLarge",
    );
    const full = apply(
      created(),
      ...Array.from({ length: 100 }, (_, i) => add(i + 1, 1)),
    );
    expectRejected(reducer, full, add(101, 1), "AttachmentLimit");

    expect(BODY_CAP).toBe(50 * 1024 * 1024);
    const big = new Uint8Array(BODY_CAP + 1);
    const reservedBig = await reserve(alice, big, "application/zip", "a.zip");
    expect(reservedBig.status).toBe(413);
    const image = await reserve(
      alice,
      PNG,
      "image/png",
      "huge.png",
      10 * 1024 * 1024 + 1,
    );
    expect(image.status).toBe(413);

    // A reservation that declares no size still meets the body cap.
    const open = await fetch(
      `${tracker.switchboard.url}/attachments/reservations`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(await authed(alice)),
        },
        body: JSON.stringify({ mimeType: "application/zip", fileName: "b" }),
      },
    );
    expect(open.status).toBe(201);
    const { reservationId } = (await open.json()) as { reservationId: string };
    const upload = await fetch(
      `${tracker.switchboard.url}/attachments/reservations/${reservationId}`,
      {
        method: "PUT",
        headers: {
          "content-type": "application/octet-stream",
          ...(await authed(alice)),
        },
        body: big,
      },
    );
    expect(upload.status).toBe(413);
  }, 60_000);

  // AC 14-11
  it("serves a raster image inline as the type its bytes are", async () => {
    const issueId = await attach(PNG, "image/png", "dot.png");
    const response = await until(
      () => download(issueId, PNG, alice),
      (r) => r.status === 200,
      5_000,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
  }, 30_000);

  // AC 14-11
  it("serves HTML declared as an image and SVG as downloads that can't run as script", async () => {
    for (const [bytes, declared, name] of [
      [HTML, "image/png", "fake.png"],
      // A page Connect previews (05 "Attachments") still downloads.
      [PAGE, "text/html", "report.html"],
      [SVG, "image/svg+xml", "logo.svg"],
      // An SVG uploaded under a raster type is still never shown inline.
      [SVG_AS_PNG, "image/png", "logo.png"],
    ] as const) {
      const issueId = await attach(bytes, declared, name);
      const response = await until(
        () => download(issueId, bytes, alice),
        (r) => r.status === 200,
        5_000,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(
        "application/octet-stream",
      );
      expect(response.headers.get("content-disposition")).toMatch(
        new RegExp(`^attachment; filename="${name}"`),
      );
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("content-security-policy")).toBe(
        DOWNLOAD_CSP,
      );
      await response.arrayBuffer();
    }
  }, 30_000);

  it("gives no bytes to a caller outside the workspace, and keeps them for readers after REMOVE_ATTACHMENT", async () => {
    const bytes = new TextEncoder().encode("quarterly numbers");
    const issueId = await attach(bytes, "text/plain", "numbers.txt");
    const readable = await until(
      () => download(issueId, bytes, alice),
      (r) => r.status === 200,
      5_000,
    );
    expect(readable.status).toBe(200);
    await readable.arrayBuffer();

    const refused = await download(issueId, bytes, mallory);
    expect(refused.status).toBe(404);
    expect(await refused.text()).not.toContain("quarterly");
    const anonymous = await fetch(
      `${tracker.switchboard.url}/attachments/${hashOf(bytes)}?documentId=${issueId}`,
    );
    expect(anonymous.status).toBe(401);

    const issue = await tracker.switchboard.client.read.get(issueId);
    const [entry] = (
      issue.state as unknown as { global: { attachments: { id: string }[] } }
    ).global.attachments;
    const removed = await tracker.switchboard.client.write.execute(
      issueId,
      "main",
      [
        Issue.actions.removeAttachment({
          id: entry.id,
          at: new Date().toISOString(),
        }),
      ],
    );
    await removed.readable;
    const after = await tracker.switchboard.client.read.get(issueId);
    expect(
      (after.state as unknown as { global: { attachments: unknown[] } }).global
        .attachments,
    ).toEqual([]);
    const history = await download(issueId, bytes, alice);
    expect(history.status).toBe(200);
    expect(await history.text()).toBe("quarterly numbers");
  }, 30_000);

  it("serves an attachment added after a plan, whose schema the attachment index can't read (PH-325)", async () => {
    const issueId = await tracker.createIssue(workspace, projectId, "Release");
    const client = tracker.switchboard.client;
    const policy = planPolicy(workspace.rosters, workspace.botAddress);
    const draft = await client.read.newDocument("issueyard/plan", {
      initialState: { auth: policy },
    });
    (draft.state as { auth?: unknown }).auth = policy;
    const added = await client.write.drives.addFile(workspace.driveId, draft);
    await added.readable;
    const init = await client.write.execute(added.documentId, "main", [
      Plan.actions.initPlan({
        issueId,
        title: "Release checklist",
        body: "Publish the notes",
        actorLabel: "Release editor",
        revisionId: randomUUID(),
        at: new Date().toISOString(),
      }),
    ]);
    await init.readable;
    const plan = await client.read.get(added.documentId);
    expect(plan.state).toMatchObject({ global: { issueId, revision: 1 } });
    const bytes = new TextEncoder().encode("Notes attached after the plan");
    const notes = await attach(bytes, "text/plain", "release.txt");
    const result = await download(notes, bytes, alice);
    expect(result.status).toBe(200);
    expect(await result.text()).toBe("Notes attached after the plan");
  }, 60_000);
});
