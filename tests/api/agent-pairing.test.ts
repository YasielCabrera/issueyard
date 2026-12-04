// Pairing, its limits and revocation (10 "Pairing", "Expiry and
// revocation", 14 §5), on a Switchboard with the hosted auth settings and
// the agent-revocation plugin.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  agentCrypto,
  claimPairing,
  fingerprint,
  pollPairing,
} from "../../packages/agent-client/src/index.js";
import agentRevocation from "../../hosts/switchboard/plugins/agent-revocation.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  callChecked,
  errorOf,
  memberFetch,
  openPairing,
  pairAgent,
  serverUrl,
  structured,
  useRenownDouble,
  type PairedAgent,
} from "../harness/agents/index.js";
import {
  startTracker,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

let tracker: Tracker;
let restore: () => void;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
const agents: PairedAgent[] = [];

const APPROVE = `mutation ($input: ApproveAgentInput!) {
  approveAgent(input: $input) { id }
}`;
const AGENTS = `query ($workspaceId: PHID!) {
  agents(workspaceId: $workspaceId) { id label appKey onBehalfOf access revokedAt lastUsedAt }
}`;
const REVOKE = `mutation ($workspaceId: PHID!, $agentId: OID!) {
  revokeAgent(workspaceId: $workspaceId, agentId: $agentId)
}`;

type AgentRow = {
  id: string;
  appKey: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
};

async function listAgents(caller: TestIdentity): Promise<AgentRow[]> {
  const result = await tracker.call<{ agents: AgentRow[] }>(
    AGENTS,
    { workspaceId: workspace.workspaceId },
    caller,
  );
  if (!result.data) throw new Error(JSON.stringify(result.errors));
  return result.data.agents;
}

/** A pairing the bridge has claimed with a fresh key. */
async function claimed() {
  const { pairingId, code } = await openPairing(tracker, workspace, alice);
  const { crypto } = await agentCrypto();
  const claim = await claimPairing(serverUrl(tracker), {
    code,
    did: crypto.did,
    client: "ticket-landia-mcp",
    clientVersion: "test",
  });
  if ("error" in claim) throw new Error(claim.error);
  return { pairingId, code, did: crypto.did };
}

const approve = (pairingId: string, fingerprintText: string) =>
  tracker.call(
    APPROVE,
    {
      input: {
        workspaceId: workspace.workspaceId,
        pairingId,
        fingerprint: fingerprintText,
      },
    },
    alice,
  );

beforeAll(async () => {
  tracker = await startTracker({
    plugins: {
      "./hosts/switchboard/plugins/agent-revocation.js": agentRevocation,
    },
  });
  restore = useRenownDouble(tracker);
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "solo");
  await tracker.createProject(alice, workspace, "TL");
}, 60_000);

afterAll(async () => {
  for (const agent of agents) agent.dispose();
  restore?.();
  await tracker?.stop();
}, 30_000);

describe("approval", () => {
  // AC 10-16
  it("fails with DELEGATION_MISSING and registers nothing when Renown holds no delegation, in a solo workspace", async () => {
    const { pairingId, did } = await claimed();
    const result = await approve(pairingId, fingerprint(did));
    expect(result.errors[0]?.extensions?.code).toBe("DELEGATION_MISSING");
    expect(await listAgents(alice)).toEqual([]);
    const state = (
      await tracker.switchboard.client.read.get(workspace.workspaceId)
    ).state as unknown as {
      global: { agents: unknown[]; members: unknown[] };
    };
    expect(state.global.members).toHaveLength(1);
    expect(state.global.agents).toEqual([]);
  });

  // AC 14-15
  it("needs the matching fingerprint, and five wrong ones lock the pairing", async () => {
    const { pairingId, did } = await claimed();
    await tracker.renown.issue(alice.wallet, did, "ticket-landia-mcp");
    for (let attempt = 1; attempt <= 5; attempt++) {
      const wrong = await approve(pairingId, "00000000");
      expect(wrong.errors[0]?.extensions?.code, `attempt ${attempt}`).toBe(
        "FINGERPRINT_MISMATCH",
      );
    }
    const locked = await approve(pairingId, fingerprint(did));
    expect(locked.errors[0]?.extensions?.code).toBe("FINGERPRINT_MISMATCH");
    expect((await pollPairing(serverUrl(tracker), pairingId)).status).toBe(
      "rejected",
    );
    expect(
      (await listAgents(alice)).map((agent) => agent.appKey),
    ).not.toContain(did);
  });
});

describe("route authentication", () => {
  // AC 10-17
  it("answers the bridge's two pairing calls without a token and every other route with 401", async () => {
    const { pairingId } = await openPairing(tracker, workspace, alice);
    const claim = await memberFetch(tracker, undefined, "agents/pair", {
      body: { code: "ZZZZZZZZZZ", did: (await agentCrypto()).crypto.did },
    });
    expect(claim.status).toBe(404);
    const poll = await memberFetch(
      tracker,
      undefined,
      `agents/pair/${pairingId}`,
    );
    expect(poll.status).toBe(200);
    expect(await poll.json()).toEqual({ status: "pending" });
    for (const [path, body] of [
      ["agents/pairings", { workspaceId: workspace.workspaceId, label: "x" }],
      [`agents/pairings/${pairingId}`, undefined],
      [`agents/pairings/${pairingId}/reject`, {}],
      ["mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }],
    ] as const) {
      const response = await memberFetch(tracker, undefined, path, { body });
      expect(response.status, path).toBe(401);
    }
  });
});

describe("revocation", () => {
  // AC 10-20
  // AC 04-7
  it("refuses the agent's next MCP call, GraphQL query and sync push, and keeps its past attribution", async () => {
    const agent = await pairAgent(tracker, workspace, alice, {
      label: "Claude Code on old-laptop",
    });
    agents.push(agent);
    const created = structured<{ ticket: { id: string; ref: string } }>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Before revoke",
        project: "TL",
      }),
    ).ticket;
    const graphql = async (path: string, query: string) =>
      fetch(`${tracker.switchboard.url}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${await agent.bearer()}`,
        },
        body: JSON.stringify({ query }),
      });
    expect(
      (await graphql("/graphql/ticket-landia", "{ __typename }")).status,
    ).toBe(200);
    const pushBefore = await graphql(
      "/graphql/r",
      "mutation { pushSyncEnvelopes(envelopes: []) }",
    );
    expect(pushBefore.status).not.toBe(401);
    expect(
      (await listAgents(alice)).find((row) => row.id === agent.agentId)
        ?.lastUsedAt,
    ).not.toBeNull();

    const revoked = await tracker.call(
      REVOKE,
      { workspaceId: workspace.workspaceId, agentId: agent.agentId },
      alice,
    );
    expect(revoked.errors).toEqual([]);

    const next = await agent.client.callTool("tl_ticket_get", {
      ticket: created.ref,
    });
    expect(errorOf(next)).toMatchObject({
      code: "denied",
      details: { reason: "revoked" },
    });
    expect(
      (await graphql("/graphql/ticket-landia", "{ __typename }")).status,
    ).toBe(401);
    const push = await graphql(
      "/graphql/r",
      "mutation { pushSyncEnvelopes(envelopes: []) }",
    );
    expect(push.status).toBe(401);

    const witness = await pairAgent(tracker, workspace, alice, {
      label: "Claude Code on new-laptop",
    });
    agents.push(witness);
    const seen = structured<{
      createdBy: string;
      activity: { summary: string }[];
    }>(await callChecked(witness, "tl_ticket_get", { ticket: created.ref }));
    expect(seen.createdBy).toContain("Claude Code on old-laptop");
    expect(seen.createdBy).toContain("revoked");
    expect(seen.activity[0].summary).toContain("Claude Code on old-laptop");
    expect(
      (await listAgents(alice)).find((row) => row.id === agent.agentId)
        ?.revokedAt,
    ).not.toBeNull();
  });
});

describe("pairing codes", () => {
  // AC 14-15
  it("are spent after one use, and the 21st wrong code from one address in an hour gets 429", async () => {
    const { code } = await openPairing(tracker, workspace, alice);
    const did = (await agentCrypto()).crypto.did;
    const url = serverUrl(tracker);
    const first = await claimPairing(url, {
      code,
      did,
      client: "t",
      clientVersion: "t",
    });
    expect("pairingId" in first).toBe(true);
    // The code is spent: claiming it again is a wrong code, the first of 20.
    const again = await claimPairing(url, {
      code,
      did,
      client: "t",
      clientVersion: "t",
    });
    expect(again).toMatchObject({ status: 404 });
    // The earlier tests sent one wrong code: route authentication's.
    for (let wrong = 3; wrong <= 20; wrong++) {
      const answer = await claimPairing(url, {
        code: "ABCDEFGHJK",
        did,
        client: "t",
        clientVersion: "t",
      });
      expect(answer, `wrong code ${wrong}`).toMatchObject({ status: 404 });
    }
    const blocked = await claimPairing(url, {
      code: "ABCDEFGHJK",
      did,
      client: "t",
      clientVersion: "t",
    });
    expect(blocked).toMatchObject({ status: 429 });
  });
});
