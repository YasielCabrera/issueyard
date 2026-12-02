// 17 "Logging": a recorded run of a Switchboard at LOG_LEVEL info, with the
// project's package and the attachment plugins, through sign-in, a
// workspace, a project, a second member, a ticket, an attachment upload
// and download and an index subscription. Every line the run prints is
// recorded with the level it was printed at, then checked: no line at info
// names a token, a JWT or an address, and no line at any level holds an
// attachment's 64-character hash.
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Ticket } from "../../document-models/ticket/index.js";
import attachmentGuard from "../../hosts/switchboard/plugins/attachment-guard.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  openSubscriptions,
  startTracker,
  until,
  type Tracker,
} from "../harness/tracker/index.js";

type Line = { level: "info" | "warn" | "error"; text: string };
const recorded: Line[] = [];
const restore: (() => void)[] = [];

/** Records what the process prints, by the level it was printed at. */
function record() {
  const consoleLevels = {
    log: "info",
    info: "info",
    debug: "info",
    warn: "warn",
    error: "error",
  } as const;
  for (const [method, level] of Object.entries(consoleLevels)) {
    const name = method as keyof typeof consoleLevels;
    const original = console[name];
    console[name] = (...args: unknown[]) => {
      recorded.push({ level, text: args.map(String).join(" ") });
      original.apply(console, args);
    };
    restore.push(() => (console[name] = original));
  }
  // Loggers that write to the streams directly: stdout at info, stderr at
  // warn, which is the least a line there can be.
  for (const [stream, level] of [
    [process.stdout, "info"],
    [process.stderr, "warn"],
  ] as const) {
    const original = stream.write.bind(stream);
    stream.write = ((chunk: unknown, ...rest: unknown[]) => {
      recorded.push({ level, text: String(chunk) });
      return (original as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof stream.write;
    restore.push(() => (stream.write = original));
  }
}

const JWT = /eyJ[\w-]{4,}\.eyJ[\w-]{4,}\.[\w-]+/;
const BEARER = /bearer\s+[\w.-]{8,}/i;
const ADDRESS = /0x[0-9a-f]{40}(?![0-9a-f])/i;
const HASH = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/i;

let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
const secrets: string[] = [];
const hashes: string[] = [];

beforeAll(async () => {
  process.env.TL_SWITCHBOARD_LOG_LEVEL = "info";
  record();
  tracker = await startTracker({
    plugins: {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
    },
  });
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  secrets.push(await alice.bearerToken(), await bob.bearerToken());

  const workspace = await tracker.createWorkspace(alice, "logged");
  const projectId = await tracker.createProject(alice, workspace, "LG");
  await tracker.addMember(workspace, bob);

  const bytes = new TextEncoder().encode(`attachment ${randomUUID()}`);
  const hash = createHash("sha256").update(bytes).digest("hex");
  hashes.push(hash);
  const ticketId = await tracker.createTicket(workspace, projectId, "Logs", [
    Ticket.actions.addAttachment({
      id: randomUUID(),
      ref: `attachment://v1:${hash}`,
      name: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: bytes.length,
      at: new Date().toISOString(),
    }),
  ]);
  const auth = { authorization: `Bearer ${await alice.bearerToken()}` };
  const reserved = await fetch(
    `${tracker.switchboard.url}/attachments/reservations`,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...auth },
      body: JSON.stringify({
        documentId: ticketId,
        mimeType: "text/plain",
        fileName: "notes.txt",
        clientHash: hash,
        sizeBytes: bytes.length,
      }),
    },
  );
  const { reservationId } = (await reserved.json()) as {
    reservationId: string;
  };
  await fetch(
    `${tracker.switchboard.url}/attachments/reservations/${reservationId}`,
    {
      method: "PUT",
      headers: { "content-type": "application/octet-stream", ...auth },
      body: bytes,
    },
  );
  await until(
    () =>
      fetch(
        `${tracker.switchboard.url}/attachments/${hash}?documentId=${ticketId}`,
        { headers: auth },
      ),
    (response) => response.status === 200,
    5_000,
  );
  // A refused download and an unauthenticated call log at warn at most.
  await fetch(
    `${tracker.switchboard.url}/attachments/${hash}?documentId=${ticketId}`,
  );
  await tracker.call(`query { account { address } }`);

  const live = await openSubscriptions(tracker.switchboard.url, bob);
  live.subscribe(
    "1",
    `subscription ($w: PHID!) { indexChanges(workspaceId: $w) { cursor } }`,
    {
      w: workspace.workspaceId,
    },
  );
  await tracker.createTicket(workspace, projectId, "Seen live");
  await live.next((m) => m.id === "1").catch(() => undefined);
  live.close();
}, 180_000);

afterAll(async () => {
  await tracker?.stop();
  for (const undo of restore.splice(0)) undo();
});

describe("a recorded run's log", () => {
  // AC 17-6
  it("names no token, JWT or address at info, and no attachment hash at any level", () => {
    // The run printed info lines at all, or the check proves nothing.
    expect(
      recorded.filter((line) => line.level === "info").length,
    ).toBeGreaterThan(5);
    const info = recorded.filter((line) => line.level === "info");
    const leaks = (pattern: RegExp, lines: Line[]) =>
      lines.filter((line) => pattern.test(line.text)).map((line) => line.text);
    expect(leaks(JWT, info)).toEqual([]);
    expect(leaks(BEARER, info)).toEqual([]);
    expect(leaks(ADDRESS, info)).toEqual([]);
    expect(
      info.filter((line) =>
        secrets.some((secret) => line.text.includes(secret)),
      ),
    ).toEqual([]);
    expect(leaks(HASH, recorded)).toEqual([]);
    expect(
      recorded.filter((line) =>
        hashes.some((hash) => line.text.includes(hash)),
      ),
    ).toEqual([]);
  });
});
