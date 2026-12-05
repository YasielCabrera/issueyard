// The Origin check of 14 §2 on a Switchboard with the origin-check plugin,
// in the hosted shape: TICKET_LANDIA_ALLOWED_ORIGINS names the accepted
// pages. The plugin reads the environment at each request.
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import originCheck from "../../hosts/switchboard/plugins/origin-check.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  openSubscriptions,
  startTracker,
  type Tracker,
} from "../harness/tracker/index.js";

const CONNECT = "https://app.ticket-landia.test";
const EVIL = "https://evil.example";

let tracker: Tracker;
let alice: TestIdentity;
const before = process.env.TICKET_LANDIA_ALLOWED_ORIGINS;

beforeAll(async () => {
  process.env.TICKET_LANDIA_ALLOWED_ORIGINS = `${CONNECT},http://127.0.0.1:6879`;
  tracker = await startTracker({
    plugins: { "./hosts/switchboard/plugins/origin-check.js": originCheck },
  });
  alice = await tracker.identity("alice");
}, 120_000);

afterAll(async () => {
  await tracker?.stop();
  if (before === undefined) delete process.env.TICKET_LANDIA_ALLOWED_ORIGINS;
  else process.env.TICKET_LANDIA_ALLOWED_ORIGINS = before;
});

const ACCOUNT = `mutation { createAccount { address } }`;

async function post(path: string, origin?: string) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
    authorization: `Bearer ${await alice.bearerToken()}`,
  };
  if (origin) headers.origin = origin;
  return fetch(`${tracker.switchboard.url}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query: ACCOUNT }),
  });
}

describe("Origin check", () => {
  // AC 14-4
  it("refuses a signed request from an origin outside the list with 403, and serves it without Origin", async () => {
    const refused = await post("/graphql/ticket-landia", EVIL);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(await refused.json())).toContain(
      "ORIGIN_NOT_ALLOWED",
    );
    const anonymousPage = await fetch(
      `${tracker.switchboard.url}/graphql/ticket-landia`,
      {
        method: "POST",
        headers: { "content-type": "application/json", origin: EVIL },
        body: JSON.stringify({ query: ACCOUNT }),
      },
    );
    expect(anonymousPage.status).toBe(403);

    const program = await post("/graphql/ticket-landia");
    expect(program.status).toBe(200);
    expect(
      ((await program.json()) as { data: { createAccount: unknown } }).data
        .createAccount,
    ).toBeTruthy();
    const page = await post("/graphql/ticket-landia", CONNECT);
    expect(page.status).toBe(200);
    await page.arrayBuffer();

    // A ticket-landia route: refused before routing, not found otherwise.
    expect(
      (await post("/api/ticket-landia/bootstrap/claim", EVIL)).status,
    ).toBe(403);
    expect((await post("/api/ticket-landia/bootstrap/claim")).status).not.toBe(
      403,
    );

    // The public subgraph and the reactor subgraph aren't covered.
    expect((await post("/graphql/ticket-landia-public", EVIL)).status).not.toBe(
      403,
    );
  }, 30_000);

  it("refuses a subscription socket from another origin and accepts Connect's", async () => {
    await expect(
      openSubscriptions(tracker.switchboard.url, alice, { origin: EVIL }),
    ).rejects.toThrow();
    const accepted = await openSubscriptions(tracker.switchboard.url, alice, {
      origin: CONNECT,
    });
    accepted.close();
  }, 30_000);
});
