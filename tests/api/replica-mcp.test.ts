// A device's replica Switchboard serves no MCP route and pairs no agent
// (02 "Replicas", 10 "Pairing"). The Switchboard here turns into a replica of
// its workspace the way a move does: `SET_SWITCHBOARD` names another key.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Workspace } from "../../document-models/workspace/index.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { memberFetch, openPairing } from "../harness/agents/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let workspace: TrackerWorkspace;

const mcp = async () =>
  fetch(`${tracker.switchboard.url}/api/ticket-landia-test-package/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${await alice.bearerToken()}`,
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "owned");
}, 120_000);

afterAll(async () => {
  await tracker?.stop();
});

describe("a Switchboard that stops owning its workspace", () => {
  // AC 10-24
  it("serves the MCP route and pairs agents while it owns the workspace, and neither once it only replicates it", async () => {
    await until(
      async () => (await mcp()).status,
      (status) => status !== 404,
      30_000,
    );
    expect((await mcp()).status).not.toBe(404);
    const owned = await openPairing(tracker, workspace, alice);
    expect(owned.pairingId).toBeTruthy();

    const state = (
      await tracker.switchboard.client.read.get(workspace.workspaceId)
    ).state as unknown as {
      global: { switchboard: { address: string; url: string } };
    };
    await (
      await tracker.switchboard.client.write.execute(
        workspace.workspaceId,
        "main",
        [
          Workspace.actions.setSwitchboard({
            switchboard: {
              ...state.global.switchboard,
              appKey: "did:key:zSomeOtherSwitchboard",
            },
            at: new Date().toISOString(),
          }),
        ],
      )
    ).readable;

    const closed = await until(
      async () => (await mcp()).status,
      (status) => status === 404,
      30_000,
    );
    expect(closed).toBe(404);
    const pairing = await memberFetch(tracker, alice, "agents/pairings", {
      body: {
        workspaceId: workspace.workspaceId,
        label: "laptop",
        access: "tickets",
        mayPostToGitHub: false,
        defaultProjectId: null,
      },
    });
    expect(pairing.status).toBe(404);
    expect(((await pairing.json()) as { code?: string }).code).toBe(
      "NOT_OWNER",
    );
  }, 120_000);
});
