// The attachment service a ticket uses, on a Switchboard with the hosted
// plugin order: attachment-guard, then Switchboard's attachments plugin.
// Bytes follow the documented order (05 "Attachments"): the ticket records
// ADD_ATTACHMENT, then the client reserves and uploads.
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectRejected } from "../../document-models/shared/testing.js";
import { Ticket } from "../../document-models/ticket/index.js";
import {
  actions,
  apply,
  created,
  reducer,
} from "../../document-models/ticket/v1/tests/helpers.js";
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

/** Records the attachment on a new ticket, then uploads its bytes. */
async function attach(bytes: Uint8Array, mimeType: string, name: string) {
  const ticketId = await tracker.createTicket(workspace, projectId, name, [
    Ticket.actions.addAttachment({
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
  return ticketId;
}

async function download(
  ticketId: string,
  bytes: Uint8Array,
  caller: TestIdentity,
) {
  return fetch(
    `${tracker.switchboard.url}/attachments/${hashOf(bytes)}?documentId=${ticketId}`,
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
    const ticketId = await attach(PNG, "image/png", "dot.png");
    const response = await until(
      () => download(ticketId, PNG, alice),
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
      [SVG, "image/svg+xml", "logo.svg"],
      // An SVG uploaded under a raster type is still never shown inline.
      [SVG_AS_PNG, "image/png", "logo.png"],
    ] as const) {
      const ticketId = await attach(bytes, declared, name);
      const response = await until(
        () => download(ticketId, bytes, alice),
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
    const ticketId = await attach(bytes, "text/plain", "numbers.txt");
    const readable = await until(
      () => download(ticketId, bytes, alice),
      (r) => r.status === 200,
      5_000,
    );
    expect(readable.status).toBe(200);
    await readable.arrayBuffer();

    const refused = await download(ticketId, bytes, mallory);
    expect(refused.status).toBe(404);
    expect(await refused.text()).not.toContain("quarterly");
    const anonymous = await fetch(
      `${tracker.switchboard.url}/attachments/${hashOf(bytes)}?documentId=${ticketId}`,
    );
    expect(anonymous.status).toBe(401);

    const ticket = await tracker.switchboard.client.read.get(ticketId);
    const [entry] = (
      ticket.state as unknown as { global: { attachments: { id: string }[] } }
    ).global.attachments;
    const removed = await tracker.switchboard.client.write.execute(
      ticketId,
      "main",
      [
        Ticket.actions.removeAttachment({
          id: entry.id,
          at: new Date().toISOString(),
        }),
      ],
    );
    await removed.readable;
    const after = await tracker.switchboard.client.read.get(ticketId);
    expect(
      (after.state as unknown as { global: { attachments: unknown[] } }).global
        .attachments,
    ).toEqual([]);
    const history = await download(ticketId, bytes, alice);
    expect(history.status).toBe(200);
    expect(await history.text()).toBe("quarterly numbers");
  }, 30_000);
});
