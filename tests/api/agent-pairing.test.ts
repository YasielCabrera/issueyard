// Pairing, its limits and revocation (10 "Pairing", "Expiry and
// revocation", 14 §5), on a Switchboard with the hosted auth settings and
// the agent-revocation plugin.
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Action } from "document-model";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Project } from "../../document-models/project/index.js";
import { Workspace } from "../../document-models/workspace/index.js";
import {
  agentCrypto,
  AgentClient,
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
  claimPairing,
  fingerprint,
  pollPairing,
  refreshWorkspaces,
  WORKSPACE_HEADER,
} from "../../packages/agent-client/src/index.js";
import agentRevocation from "../../hosts/switchboard/plugins/agent-revocation.js";
import type { Tailnet } from "../../processors/agent-gateway/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  checkedClient,
  errorOf,
  grantsOf,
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

const anyString: unknown = expect.any(String);
const pairingCodeShape: unknown = expect.stringMatching(/^[2-9A-HJ-NP-Z]{10}$/);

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
const GRANT = `mutation ($agentId: OID!, $grant: AgentGrantInput!) {
  grantAgent(agentId: $agentId, grant: $grant) { id access revokedAt }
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

/** `POST …/agents/pair/start` without a token, as `issueyard-mcp pair` without a code does. */
async function start(
  body: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  const did = (await agentCrypto()).crypto.did;
  const response = await fetch(`${serverUrl(tracker)}/agents/pair/start`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      ...headers,
    },
    body: JSON.stringify({
      did,
      client: "issueyard-mcp",
      clientVersion: "test",
      ...body,
    }),
  });
  return {
    status: response.status,
    did,
    body: (await response.json()) as {
      pairingId: string;
      code: string;
      expiresAt: string;
      connectUrl: string | null;
      approval: "device" | "code";
      error?: string;
    },
  };
}

const claim = (code: string, label = "Codex on build-box") =>
  memberFetch(tracker, alice, "agents/pairings/claim", {
    body: { code, label },
  });

/** A pairing the bridge has claimed with a fresh key. */
async function claimed() {
  const { pairingId, code } = await openPairing(tracker, alice);
  const { crypto } = await agentCrypto();
  const claim = await claimPairing(serverUrl(tracker), {
    code,
    did: crypto.did,
    client: "issueyard-mcp",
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
        pairingId,
        fingerprint: fingerprintText,
        grants: grantsOf(workspace),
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
  await tracker.createProject(alice, workspace, "IY");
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
    await tracker.renown.issue(alice.wallet, did, "issueyard-mcp");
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
    const { pairingId } = await openPairing(tracker, alice);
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
      ["agents/pairings", { label: "x" }],
      ["agents/pairings/claim", { code: "ZZZZZZZZZZ", label: "x" }],
      ["agents/mine", undefined],
      ["agents/incoming-pairings", undefined],
      ["agents/workspaces", undefined],
      [`agents/pairings/${pairingId}`, undefined],
      [`agents/pairings/${pairingId}/reject`, {}],
      ["mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }],
    ] as const) {
      const response = await memberFetch(tracker, undefined, path, { body });
      expect(response.status, path).toBe(401);
    }
    expect(
      (await memberFetch(tracker, alice, "agents/incoming-pairings")).status,
    ).toBe(404);
  });
});

describe("pairings the bridge starts", () => {
  // AC 10-27
  it("are hidden until a member claims one with the code, and then wait for that member's approval", async () => {
    const url = serverUrl(tracker);
    const { status, did, body: started } = await start();
    expect(status).toBe(201);
    expect(started).toEqual({
      pairingId: anyString,
      code: pairingCodeShape,
      expiresAt: anyString,
      connectUrl: null,
      approval: "code",
    });
    // Nobody reads a started pairing through the member view.
    expect(
      (
        await memberFetch(
          tracker,
          alice,
          `agents/pairings/${started.pairingId}`,
        )
      ).status,
    ).toBe(404);
    expect(await pollPairing(url, started.pairingId)).toEqual({
      status: "pending",
    });
    // Another bridge can't spend its code.
    const other = await claimPairing(url, {
      code: started.code,
      did: (await agentCrypto()).crypto.did,
      client: "t",
      clientVersion: "t",
    });
    expect(other).toMatchObject({ status: 404 });

    expect((await claim(started.code, " ")).status).toBe(400);
    const claimed = await claim(started.code.toLowerCase());
    expect(claimed.status).toBe(200);
    expect(await claimed.json()).toEqual({
      pairingId: started.pairingId,
      expiresAt: started.expiresAt,
    });
    expect(
      await (
        await memberFetch(
          tracker,
          alice,
          `agents/pairings/${started.pairingId}`,
        )
      ).json(),
    ).toEqual({
      status: "requested",
      fingerprint: fingerprint(did),
      did,
      client: "issueyard-mcp",
      clientVersion: "test",
    });
    // The code is spent.
    expect((await claim(started.code)).status).toBe(404);

    await tracker.renown.issue(alice.wallet, did, "issueyard-mcp");
    expect((await approve(started.pairingId, fingerprint(did))).errors).toEqual(
      [],
    );
    expect(await pollPairing(url, started.pairingId)).toMatchObject({
      status: "approved",
      workspaces: [{ slug: "solo" }],
    });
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
    const created = structured<{ issue: { id: string; ref: string } }>(
      await agent.client.callTool("iy_issue_create", {
        title: "Before revoke",
        project: "IY",
      }),
    ).issue;
    const graphql = async (path: string, query: string) =>
      fetch(`${tracker.switchboard.url}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${await agent.bearer()}`,
        },
        body: JSON.stringify({ query }),
      });
    expect((await graphql("/graphql/issueyard", "{ __typename }")).status).toBe(
      200,
    );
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

    const next = await agent.client.callTool("iy_issue_get", {
      issue: created.ref,
    });
    expect(errorOf(next)).toMatchObject({
      code: "denied",
      details: { reason: "revoked" },
    });
    expect((await graphql("/graphql/issueyard", "{ __typename }")).status).toBe(
      401,
    );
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
      issue: { createdBy: string; activity: { summary: string }[] };
    }>(
      await witness.client.callTool("iy_issue_get", { issue: created.ref }),
    ).issue;
    expect(seen.createdBy).toContain("Claude Code on old-laptop");
    expect(seen.createdBy).toContain("revoked");
    expect(seen.activity[0].summary).toContain("Claude Code on old-laptop");
    expect(
      (await listAgents(alice)).find((row) => row.id === agent.agentId)
        ?.revokedAt,
    ).not.toBeNull();
  });
});

describe("one agent in several workspaces", () => {
  type Mine = {
    workspaces: { id: string; slug: string; role: string }[];
    agents: {
      id: string;
      grants: {
        workspaceId: string;
        access: string;
        revokedAt: string | null;
      }[];
    }[];
  };
  const mine = async () =>
    (await (await memberFetch(tracker, alice, "agents/mine")).json()) as Mine;
  const grant = (
    agentId: string,
    target: TrackerWorkspace,
    access: "ISSUES" | "READ_ONLY" = "ISSUES",
  ) =>
    tracker.call(
      GRANT,
      {
        agentId,
        grant: {
          workspaceId: target.workspaceId,
          access,
          mayPostToGitHub: false,
        },
      },
      alice,
    );
  const revoke = (target: TrackerWorkspace, agentId: string) =>
    tracker.call(REVOKE, { workspaceId: target.workspaceId, agentId }, alice);

  let second: TrackerWorkspace;
  let third: TrackerWorkspace;
  let agent: PairedAgent;
  const clientIn = async (target: TrackerWorkspace) => {
    const connection = await refreshWorkspaces(
      { configDir: agent.configDir },
      agent.connection,
    );
    const workspace = connection.workspaces.find(
      (entry) => entry.id === target.workspaceId,
    );
    if (!workspace) throw new Error(`${target.slug} isn't granted`);
    return checkedClient(
      await AgentClient.open(
        { configDir: agent.configDir },
        connection,
        workspace,
      ),
    );
  };

  beforeAll(async () => {
    second = await tracker.createWorkspace(alice, "second");
    await tracker.createProject(alice, second, "SE");
    third = await tracker.createWorkspace(alice, "third");
    await tracker.createProject(alice, third, "TH");
    agent = await pairAgent(tracker, workspace, alice, {
      label: "Claude Code on two-desks",
      also: [second],
    });
    agents.push(agent);
  }, 60_000);

  // AC 10-25
  it("pairs once into two workspaces, and each session works in the workspace the bridge names", async () => {
    expect(
      agent.connection.workspaces.map((entry) => entry.slug).sort(),
    ).toEqual(["second", "solo"]);
    const inSolo = structured<{ slug: string }>(
      await agent.client.callTool("iy_workspace_get", {}),
    );
    expect(inSolo.slug).toBe("solo");
    const secondClient = await clientIn(second);
    const inSecond = structured<{ slug: string }>(
      await secondClient.callTool("iy_workspace_get", {}),
    );
    expect(inSecond.slug).toBe("second");

    const listed = await mine();
    expect(listed.workspaces.map((entry) => entry.slug)).toEqual(
      expect.arrayContaining(["solo", "second", "third"]),
    );
    const row = listed.agents.find((entry) => entry.id === agent.agentId);
    expect(row?.grants.map((entry) => entry.workspaceId).sort()).toEqual(
      [workspace.workspaceId, second.workspaceId].sort(),
    );
  });

  // AC 10-25
  it("asks a bridge that names no workspace to name one", async () => {
    const response = await fetch(`${serverUrl(tracker)}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
        authorization: `Bearer ${await agent.bearer()}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("--workspace");
  });

  /** Runs `act` and returns the MCP requests it sent: the tool called and the workspace header. */
  const sent = async (act: () => Promise<unknown>) => {
    const real = globalThis.fetch;
    const seen: { url: string; tool?: string; workspace?: string }[] = [];
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const headers = new Headers(init?.headers);
        const body =
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as { params?: { name?: string } })
            : undefined;
        seen.push({
          url,
          tool: body?.params?.name,
          workspace: headers.get(WORKSPACE_HEADER) ?? undefined,
        });
        return real(input, init);
      });
    try {
      await act();
    } finally {
      spy.mockRestore();
    }
    return seen;
  };

  // AC 10-25
  it("lists an optional workspace argument on every tool, and routes a call to the workspace it names", async () => {
    const tools = await agent.client.listTools();
    for (const tool of tools) {
      const schema = tool.inputSchema as {
        properties: Partial<Record<string, { type: string }>>;
        required?: string[];
      };
      expect(schema.properties.workspace?.type, tool.name).toBe("string");
      expect(schema.required ?? []).not.toContain("workspace");
    }
    expect(
      (
        tools[0].inputSchema as {
          properties: { workspace: { description: string } };
        }
      ).properties.workspace.description,
    ).toContain("Pass it only when the user names that workspace");

    let created: Awaited<ReturnType<typeof agent.client.callTool>> | undefined;
    const requests = await sent(async () => {
      created = await agent.client.callTool("iy_issue_create", {
        title: "Created from solo into second",
        project: "SE",
        workspace: "second",
      });
    });
    const issue = structured<{ issue: { ref: string; url: string } }>(
      created!,
    ).issue;
    expect(issue.ref).toMatch(/^SE-/);
    expect(issue.url).toContain("/second/");
    const mcp = requests.filter((entry) => entry.url.endsWith("/mcp"));
    expect(mcp.map((entry) => entry.tool)).toEqual([
      "iy_issue_create",
      "iy_commit",
    ]);
    expect(mcp.map((entry) => entry.workspace)).toEqual([
      second.workspaceId,
      second.workspaceId,
    ]);

    // An attachment's upload goes to the named workspace too. This server
    // takes no uploads, so the call ends there.
    const note = join(mkdtempSync(join(tmpdir(), "two-desks-")), "note.txt");
    writeFileSync(note, "uploaded to second");
    const uploads = await sent(() =>
      agent.client.callTool("iy_issue_create", {
        title: "With a file",
        project: "SE",
        attachments: [{ path: note }],
        workspace: "second",
      }),
    );
    const upload = uploads.find(
      (entry) => entry.tool === "iy_attachment_upload",
    );
    expect(upload?.workspace).toBe(second.workspaceId);

    // Without the argument, the session's workspace applies.
    const home = await sent(() =>
      agent.client.callTool("iy_workspace_get", {}),
    );
    expect(home.find((entry) => entry.url.endsWith("/mcp"))?.workspace).toBe(
      workspace.workspaceId,
    );

    // iy_issue_create_many sends its call and each item's commit there too.
    let many: Awaited<ReturnType<typeof agent.client.callTool>> | undefined;
    const batch = await sent(async () => {
      many = await agent.client.callTool("iy_issue_create_many", {
        items: [{ title: "Created many into second", project: "SE" }],
        workspace: "second",
      });
    });
    expect(
      structured<{ results: { issue: { url: string } }[] }>(many!).results[0]
        .issue.url,
    ).toContain("/second/");
    expect(
      batch
        .filter((entry) => entry.url.endsWith("/mcp"))
        .map((entry) => [entry.tool, entry.workspace]),
    ).toEqual([
      ["iy_issue_create_many", second.workspaceId],
      ["iy_commit", second.workspaceId],
    ]);
  });

  // AC 10-25
  it("asks the server again for a slug it doesn't know, then names the granted ones", async () => {
    let result: Awaited<ReturnType<typeof agent.client.callTool>> | undefined;
    const requests = await sent(async () => {
      result = await agent.client.callTool("iy_workspace_get", {
        workspace: "third",
      });
    });
    expect(requests.map((entry) => new URL(entry.url).pathname)).toEqual([
      expect.stringMatching(/\/agents\/workspaces$/),
    ]);
    const error = errorOf(result!);
    expect(error).toMatchObject({
      code: "invalid_input",
      details: { field: "workspace" },
    });
    expect((error.details.workspaces as string[]).sort()).toEqual([
      "second",
      "solo",
    ]);
    expect(error.message).toContain("second");
    expect(error.message).toContain("solo");
  });

  // AC 10-25
  it("points a not_found key at the granted workspace that has its project", async () => {
    const error = errorOf(
      await agent.client.callTool("iy_issue_get", { issue: "SE-1" }),
    );
    expect(error.code).toBe("not_found");
    expect(error.message).toContain(
      'SE is a project in second. If the user means that workspace, pass workspace: "second".',
    );
    const elsewhere = await agent.client.callTool("iy_issue_get", {
      issue: "SE-1",
      workspace: "second",
    });
    expect(elsewhere.isError).toBeFalsy();
    const item = errorOf(
      await agent.client.callTool("iy_issue_create_many", {
        items: [{ title: "Meant for second", project: "SE" }],
      }),
    );
    expect(item.code).toBe("not_found");
    expect(item.message).toContain('pass workspace: "second".');
  });

  // AC 10-25
  it("adds no hint to a not_found status whose name looks like a project key", async () => {
    const error = errorOf(
      await agent.client.callTool("iy_issue_create", {
        title: "Status that is only a key",
        project: "IY",
        status: "SE",
      }),
    );
    expect(error).toMatchObject({
      code: "not_found",
      details: { kind: "status", ref: "SE" },
    });
    expect(error.message).not.toContain("is a project in");
  });

  // AC 10-25
  it("hides and refuses the workspace argument with --lock-workspace", async () => {
    const locked = await AgentClient.open(
      { configDir: agent.configDir },
      agent.connection,
      agent.client.workspace,
      { lockWorkspace: true },
    );
    for (const tool of await locked.listTools())
      expect(
        (tool.inputSchema as { properties: Record<string, unknown> })
          .properties,
        tool.name,
      ).not.toHaveProperty("workspace");
    expect(
      errorOf(
        await locked.callTool("iy_workspace_get", { workspace: "second" }),
      ),
    ).toMatchObject({ code: "invalid_input", details: { field: "workspace" } });
    const missing = errorOf(
      await locked.callTool("iy_issue_get", { issue: "SE-1" }),
    );
    expect(missing.message).not.toContain("pass workspace");
  });

  // AC 10-25
  it("keeps a different access level in each workspace", async () => {
    const changed = await grant(agent.agentId, second, "READ_ONLY");
    expect(changed.errors).toEqual([]);
    const secondClient = await clientIn(second);
    // A locked bridge lists only what the server lists for its workspace.
    const locked = await AgentClient.open(
      { configDir: agent.configDir },
      agent.connection,
      secondClient.workspace,
      { lockWorkspace: true },
    );
    const names = (await locked.listTools()).map((tool) => tool.name);
    expect(names).not.toContain("iy_issue_create");
    const write = await secondClient.callTool("iy_issue_create", {
      title: "Read-only here",
      project: "SE",
    });
    expect(errorOf(write)).toMatchObject({
      code: "denied",
      details: { reason: "access_level" },
    });
    // The same write from the solo session, naming second, is refused by the server too.
    const named = await agent.client.callTool("iy_issue_create", {
      title: "Read-only here",
      project: "SE",
      workspace: "second",
    });
    expect(errorOf(named)).toMatchObject({
      code: "denied",
      details: { reason: "access_level" },
    });
    const elsewhere = await agent.client.callTool("iy_issue_create", {
      title: "Allowed in solo",
      project: "IY",
    });
    expect(elsewhere.isError).toBeFalsy();
  });

  // AC 10-60
  it("lists the write tools from a read-only session when another workspace grants issues, and routes the write there", async () => {
    expect((await grant(agent.agentId, second, "READ_ONLY")).errors).toEqual(
      [],
    );
    const reader = await clientIn(second);
    expect(reader.workspace.access).toBe("read-only");
    const tools = await reader.listTools();
    const create = tools.find((tool) => tool.name === "iy_issue_create");
    expect(create?.inputSchema.properties).toHaveProperty("workspace");
    const routed = await reader.callTool("iy_issue_create", {
      title: "Written from the read-only session",
      project: "IY",
      workspace: workspace.slug,
    });
    expect(structured<{ issue: { url: string } }>(routed).issue.url).toContain(
      `/${workspace.slug}/`,
    );
    const refused = errorOf(
      await reader.callTool("iy_issue_create", {
        title: "Read-only here",
        project: "SE",
      }),
    );
    expect(refused).toMatchObject({
      code: "denied",
      details: { reason: "access_level" },
    });
    expect(refused.message).toContain("read-only in second");
    expect(refused.message).toContain(`workspace: "${workspace.slug}"`);
    // A write whose attachment upload is refused gets the same hint.
    const file = join(mkdtempSync(join(tmpdir(), "iy-read-only-")), "a.txt");
    writeFileSync(file, "a");
    const withFile = errorOf(
      await reader.callTool("iy_issue_create", {
        title: "Read-only here",
        project: "SE",
        attachments: [{ path: file }],
      }),
    );
    expect(withFile.details).toMatchObject({ reason: "access_level" });
    expect(withFile.message).toContain(`workspace: "${workspace.slug}"`);
  });

  // AC 10-25
  it("adds a workspace without a new pairing, and a removed workspace stays removed while the others work", async () => {
    expect((await grant(agent.agentId, third)).errors).toEqual([]);
    // The bridge's stored list lacks third, so it asks the server again.
    expect(
      structured<{ slug: string }>(
        await agent.client.callTool("iy_workspace_get", { workspace: "third" }),
      ).slug,
    ).toBe("third");
    const thirdClient = await clientIn(third);
    expect(
      structured<{ slug: string }>(
        await thirdClient.callTool("iy_workspace_get", {}),
      ).slug,
    ).toBe("third");

    expect((await revoke(second, agent.agentId)).errors).toEqual([]);
    const secondClient = checkedClient(
      await AgentClient.open(
        { configDir: agent.configDir },
        agent.connection,
        agent.connection.workspaces.find((entry) => entry.slug === "second")!,
      ),
    );
    expect(
      errorOf(await secondClient.callTool("iy_workspace_get", {})),
    ).toMatchObject({ code: "denied", details: { reason: "revoked" } });
    expect(
      (await agent.client.callTool("iy_workspace_get", {})).isError,
    ).toBeFalsy();
    const again = await grant(agent.agentId, second);
    expect(again.errors[0]?.extensions?.code).toBe("AGENT_REVOKED");

    // Still granted elsewhere, so the key's bearer passes outside MCP.
    const graphql = async () =>
      fetch(`${tracker.switchboard.url}/graphql/issueyard`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${await agent.bearer()}`,
        },
        body: JSON.stringify({ query: "{ __typename }" }),
      });
    expect((await graphql()).status).toBe(200);
    expect((await revoke(workspace, agent.agentId)).errors).toEqual([]);
    expect((await revoke(third, agent.agentId)).errors).toEqual([]);
    expect((await graphql()).status).toBe(401);
    const row = (await mine()).agents.find(
      (entry) => entry.id === agent.agentId,
    );
    expect(row?.grants.every((entry) => entry.revokedAt !== null)).toBe(true);
  });

  // AC 10-25
  it("registers nothing when one of the workspaces isn't the member's", async () => {
    const bob = await tracker.identity("bob");
    const bobs = await tracker.createWorkspace(bob, "bobs");
    const { pairingId, did } = await claimed();
    await tracker.renown.issue(alice.wallet, did, "issueyard-mcp");
    const result = await tracker.call(
      APPROVE,
      {
        input: {
          pairingId,
          fingerprint: fingerprint(did),
          grants: [...grantsOf(workspace), ...grantsOf(bobs)],
        },
      },
      alice,
    );
    expect(result.errors[0]?.extensions?.code).toBe("NOT_FOUND");
    expect((await listAgents(alice)).map((row) => row.appKey)).not.toContain(
      did,
    );
  });

  // AC 10-25
  it("renews every workspace of an agent with one approval, and a renewal can't change them", async () => {
    const renewed = await pairAgent(tracker, workspace, alice, {
      label: "Claude Code on renewing",
      also: [second],
    });
    agents.push(renewed);
    const open = async () => {
      const response = await memberFetch(tracker, alice, "agents/pairings", {
        body: { agentId: renewed.agentId },
      });
      expect(response.status).toBe(201);
      return ((await response.json()) as { pairingId: string }).pairingId;
    };
    const withGrants = await tracker.call(
      APPROVE,
      {
        input: {
          pairingId: await open(),
          fingerprint: fingerprint(renewed.did),
          grants: grantsOf(third),
        },
      },
      alice,
    );
    expect(withGrants.errors[0]?.extensions?.code).toBe("INVALID_INPUT");
    const renewal = await tracker.call<{ approveAgent: { id: string }[] }>(
      APPROVE,
      {
        input: {
          pairingId: await open(),
          fingerprint: fingerprint(renewed.did),
        },
      },
      alice,
    );
    expect(renewal.errors).toEqual([]);
    expect(renewal.data?.approveAgent).toHaveLength(2);
  });
});

describe("project scope", () => {
  const scope = (
    agentId: string,
    target: TrackerWorkspace,
    projectIds: string[] | null,
  ) =>
    tracker.call(
      GRANT,
      {
        agentId,
        grant: {
          workspaceId: target.workspaceId,
          access: "ISSUES",
          mayPostToGitHub: false,
          projectIds,
        },
      },
      alice,
    );

  let scoped: TrackerWorkspace;
  let alpha: string;
  let beta: string;
  let agent: PairedAgent;

  beforeAll(async () => {
    scoped = await tracker.createWorkspace(alice, "scoped");
    alpha = await tracker.createProject(alice, scoped, "AA");
    beta = await tracker.createProject(alice, scoped, "BB");
    agent = await pairAgent(tracker, scoped, alice, {
      label: "Claude Code on one-project",
      projectIds: [alpha],
    });
    agents.push(agent);
  }, 60_000);

  // AC 10-26
  it("shows an agent granted one project only that project, and creates there by default", async () => {
    const seen = structured<{ projects: { key: string }[] }>(
      await agent.client.callTool("iy_workspace_get", {}),
    );
    expect(seen.projects.map((project) => project.key)).toEqual(["AA"]);
    expect(
      errorOf(
        await agent.client.callTool("iy_issue_create", {
          title: "Outside the grant",
          project: "BB",
        }),
      ),
    ).toMatchObject({ code: "not_found", details: { kind: "project" } });
    const created = structured<{ issue: { ref: string } }>(
      await agent.client.callTool("iy_issue_create", { title: "Defaulted" }),
    );
    expect(created.issue.ref).toMatch(/^AA-/);
  });

  // AC 10-26
  it("widens to every project and narrows again with grantAgent", async () => {
    expect((await scope(agent.agentId, scoped, null)).errors).toEqual([]);
    const made = structured<{ issue: { id: string; ref: string } }>(
      await agent.client.callTool("iy_issue_create", {
        title: "In BB while allowed",
        project: "BB",
      }),
    );
    expect(made.issue.ref).toMatch(/^BB-/);

    expect((await scope(agent.agentId, scoped, [alpha])).errors).toEqual([]);
    expect(
      errorOf(
        await agent.client.callTool("iy_issue_get", { issue: made.issue.ref }),
      ),
    ).toMatchObject({ code: "not_found", details: { kind: "issue" } });

    const row = (
      (await (await memberFetch(tracker, alice, "agents/mine")).json()) as {
        agents: {
          id: string;
          grants: { workspaceId: string; projectIds: string[] | null }[];
        }[];
      }
    ).agents.find((entry) => entry.id === agent.agentId);
    expect(row?.grants).toEqual([
      expect.objectContaining({
        workspaceId: scoped.workspaceId,
        projectIds: [alpha],
      }),
    ]);
  });

  // AC 10-26
  it("refuses an empty project list and a project of another workspace", async () => {
    const empty = await scope(agent.agentId, scoped, []);
    expect(empty.errors[0]?.extensions?.code).toBe("INVALID_INPUT");
    const foreign = await tracker.createProject(alice, workspace, "FX");
    const elsewhere = await scope(agent.agentId, scoped, [beta, foreign]);
    expect(elsewhere.errors[0]?.extensions?.code).toBe("INVALID_INPUT");
  });
});

describe("the workspaces an agent may use", () => {
  type Listed = {
    workspaces: {
      slug: string;
      name: string;
      access: string;
      current: boolean;
      projects: { key: string; name: string }[];
    }[];
  };
  let home: TrackerWorkspace;
  let away: TrackerWorkspace;
  let agent: PairedAgent;

  const listedFrom = async (target: TrackerWorkspace) => {
    // The bridge's refresh drops a revoked workspace; its stored entry still opens one.
    const connection = await refreshWorkspaces(
      { configDir: agent.configDir },
      agent.connection,
    );
    const granted = (entries: typeof connection.workspaces) =>
      entries.find((entry) => entry.id === target.workspaceId);
    const session = checkedClient(
      await AgentClient.open(
        { configDir: agent.configDir },
        connection,
        (granted(connection.workspaces) ??
          granted(agent.connection.workspaces))!,
      ),
    );
    const result = await session.callTool("iy_workspace_get", {});
    if (result.isError) return { error: errorOf(result) };
    return {
      slugs: structured<Listed>(result).workspaces.map((entry) => entry.slug),
      listed: structured<Listed>(result).workspaces,
    };
  };
  const run = async (documentId: string, actions: Action[]) =>
    (
      await tracker.switchboard.client.write.execute(
        documentId,
        "main",
        actions,
      )
    ).readable;
  const expireIn = (target: TrackerWorkspace, expiresAt: string | null) =>
    run(target.workspaceId, [
      Workspace.actions.updateAgent({
        id: agent.agentId,
        expiresAt,
        at: new Date().toISOString(),
      }),
    ]);
  const ownersRoster = async (
    target: TrackerWorkspace,
    change: "addMember" | "removeMember",
  ) => {
    const group = await tracker.switchboard.client.read.getDocumentModelModule(
      "powerhouse/reactor-group",
    );
    const action = (group.actions as Record<string, (input: object) => Action>)[
      change
    ];
    await run(target.rosters.owners, [
      action({ address: alice.address.toLowerCase() }),
    ]);
  };

  beforeAll(async () => {
    home = await tracker.createWorkspace(alice, "home");
    const ha = await tracker.createProject(alice, home, "HA");
    await tracker.createProject(alice, home, "HB");
    away = await tracker.createWorkspace(alice, "away");
    await tracker.createProject(alice, away, "AW");
    const archived = await tracker.createProject(alice, away, "AX");
    await run(archived, [
      Project.actions.archiveProject({ at: new Date().toISOString() }),
    ]);
    agent = await pairAgent(tracker, home, alice, {
      label: "Claude Code on migrating",
      projectIds: [ha],
      also: [away],
    });
    agents.push(agent);
    const readOnly = await tracker.call(
      GRANT,
      {
        agentId: agent.agentId,
        grant: {
          workspaceId: away.workspaceId,
          access: "READ_ONLY",
          mayPostToGitHub: false,
        },
      },
      alice,
    );
    expect(readOnly.errors).toEqual([]);
  }, 60_000);

  // AC 10-35
  it("lists every granted workspace from either session, with its own access and granted unarchived projects", async () => {
    const entries = (current: TrackerWorkspace) => [
      {
        slug: "away",
        name: "away",
        access: "read-only",
        current: current === away,
        projects: [{ key: "AW", name: "AW" }],
      },
      {
        slug: "home",
        name: "home",
        access: "issues",
        current: current === home,
        projects: [{ key: "HA", name: "HA" }],
      },
    ];
    for (const current of [home, away]) {
      const { listed } = await listedFrom(current);
      expect(listed![0].slug).toBe(current.slug);
      expect([...listed!].sort((a, b) => a.slug.localeCompare(b.slug))).toEqual(
        entries(current),
      );
    }
  });

  // AC 10-35
  it("leaves out a workspace whose grant expired or was revoked, or whose member left", async () => {
    await expireIn(away, new Date(Date.now() - 60_000).toISOString());
    expect(await listedFrom(away)).toMatchObject({
      error: { code: "denied", details: { reason: "expired" } },
    });
    expect((await listedFrom(home)).slugs).toEqual(["home"]);
    await expireIn(away, null);

    await ownersRoster(away, "removeMember");
    expect(await listedFrom(away)).toMatchObject({
      error: { code: "denied", details: { reason: "revoked" } },
    });
    expect((await listedFrom(home)).slugs).toEqual(["home"]);
    await ownersRoster(away, "addMember");
    expect((await listedFrom(home)).slugs?.sort()).toEqual(["away", "home"]);

    expect(
      (
        await tracker.call(
          REVOKE,
          { workspaceId: away.workspaceId, agentId: agent.agentId },
          alice,
        )
      ).errors,
    ).toEqual([]);
    expect(await listedFrom(away)).toMatchObject({
      error: { code: "denied", details: { reason: "revoked" } },
    });
    expect((await listedFrom(home)).slugs).toEqual(["home"]);
  });
});

describe("the bridge's workspace list", () => {
  let vaults: TrackerWorkspace;
  let made: PairedAgent;

  beforeAll(async () => {
    vaults = await tracker.createWorkspace(alice, "vaults");
    await tracker.createProject(alice, vaults, "OPEN");
    const restricted = await tracker.call(
      `mutation ($workspaceId: PHID!) {
        createProject(input: { workspaceId: $workspaceId, key: "VAULT", name: "VAULT", restricted: true }) { projectId }
      }`,
      { workspaceId: vaults.workspaceId },
      alice,
    );
    expect(restricted.errors).toEqual([]);
    const bob = await tracker.identity("bob");
    await tracker.addMember(vaults, bob);
    made = await pairAgent(tracker, vaults, bob, {
      label: "Claude Code on bob-laptop",
    });
    agents.push(made);
  }, 60_000);

  // AC 10-60
  it("leaves out a restricted project the agent's member may not read", async () => {
    const keys = (connection: typeof made.connection) =>
      connection.workspaces
        .find((entry) => entry.id === vaults.workspaceId)
        ?.projects.map((project) => project.key);
    // The pairing poll and the refresh both answer from the same list.
    expect(keys(made.connection)).toEqual(["OPEN"]);
    expect(
      keys(
        await refreshWorkspaces({ configDir: made.configDir }, made.connection),
      ),
    ).toEqual(["OPEN"]);
  });
});

// Switchboard loads the gateway through Node. An import through Vitest
// would reset a different instance of the in-process counters.
function resetPairingLimits() {
  const gateway = createRequire(import.meta.url)(
    "../../processors/agent-gateway/index.ts",
  ) as { resetPairingLimits(): void };
  gateway.resetPairingLimits();
}

describe("pairing codes", () => {
  // AC 14-15
  it("are spent after one use, and the 21st wrong code from one address in an hour gets 429", async () => {
    resetPairingLimits();
    const { code } = await openPairing(tracker, alice);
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
    for (let wrong = 2; wrong <= 20; wrong++) {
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

describe("pairings from the owner's Tailscale devices", () => {
  const TAILNET = Symbol.for("issueyard.tailnet");
  const DEVICE = "100.64.0.7";
  type Incoming = {
    pairingId: string;
    code: string;
    label: string;
    fingerprint: string;
    client: string | null;
    device: { name: string; os: string; dnsName: string };
    expiresAt: string;
  };
  const incoming = async (member: TestIdentity) => {
    const response = await memberFetch(
      tracker,
      member,
      "agents/incoming-pairings",
    );
    expect(response.status).toBe(200);
    return (await response.json()) as Incoming[];
  };

  beforeAll(() => {
    const device = {
      device: "alice-win",
      os: "windows",
      dnsName: "alice-win.tail1234.ts.net",
    };
    const tailnet: Tailnet = {
      callerOf: (req) => {
        const forwarded = req.headers["x-forwarded-for"];
        const last = String(forwarded).split(",").at(-1)?.trim();
        return Promise.resolve(last === DEVICE ? device : null);
      },
      status: () =>
        Promise.resolve({
          state: "running",
          dnsName: null,
          serving: null,
          missing: [],
          sync: { url: null },
        }),
      share: () => tailnet.status(),
      owner: () => alice.address,
      origin: () => null,
    };
    Reflect.set(globalThis, TAILNET, tailnet);
  });
  afterAll(() => Reflect.deleteProperty(globalThis, TAILNET));

  // AC 10-63
  it("are listed for the install owner only, and approve with the listed fingerprint", async () => {
    const url = serverUrl(tracker);
    const {
      status,
      did,
      body: started,
    } = await start(
      { label: "Claude Code on alice-win" },
      { "x-forwarded-for": DEVICE },
    );
    expect(status).toBe(201);
    expect(started.approval).toBe("device");
    const [listed] = await incoming(alice);
    expect(listed).toEqual({
      pairingId: started.pairingId,
      code: started.code,
      label: "Claude Code on alice-win",
      fingerprint: fingerprint(did),
      client: "issueyard-mcp",
      device: {
        name: "alice-win",
        os: "windows",
        dnsName: "alice-win.tail1234.ts.net",
      },
      expiresAt: started.expiresAt,
    });
    expect(await incoming(await tracker.identity("bob"))).toEqual([]);

    const claimed = await claim(listed.code, listed.label);
    expect(claimed.status).toBe(200);
    expect(await incoming(alice)).toEqual([]);
    await tracker.renown.issue(alice.wallet, did, "issueyard-mcp");
    expect(
      (await approve(listed.pairingId, listed.fingerprint)).errors,
    ).toEqual([]);
    expect(await pollPairing(url, started.pairingId)).toMatchObject({
      status: "approved",
      workspaces: [{ slug: "solo" }],
    });
  });

  // AC 10-63
  it("leave a start from anywhere else hidden, with the code to type", async () => {
    const { body: started } = await start(
      {},
      { "x-forwarded-for": "100.64.0.8" },
    );
    expect(started.approval).toBe("code");
    expect(
      (await incoming(alice)).map((entry) => entry.pairingId),
    ).not.toContain(started.pairingId);
  });

  it("reject through the claim", async () => {
    const { body: started } = await start({}, { "x-forwarded-for": DEVICE });
    const [listed] = await incoming(alice);
    expect(listed.pairingId).toBe(started.pairingId);
    expect((await claim(listed.code, listed.label)).status).toBe(200);
    expect(
      (
        await memberFetch(
          tracker,
          alice,
          `agents/pairings/${listed.pairingId}/reject`,
          { body: {} },
        )
      ).status,
    ).toBe(200);
    expect(await pollPairing(serverUrl(tracker), started.pairingId)).toEqual({
      status: "rejected",
    });
  });
});

describe("limits on pairings the bridge starts", () => {
  // AC 10-27
  it("count a member's wrong codes, 20 an hour, and refuse the 21st claim before looking at its code", async () => {
    resetPairingLimits();
    for (let wrong = 1; wrong <= 20; wrong++) {
      const answer = await claim("ABCDEFGHJK");
      expect(answer.status, `wrong code ${wrong}`).toBe(404);
      expect(Object.keys((await answer.json()) as object)).toEqual(["error"]);
    }
    const { body: started } = await start();
    expect((await claim(started.code)).status).toBe(429);
  });

  // AC 10-27
  it("let one address start 20 an hour, and name the hosted app to claim them in", async () => {
    resetPairingLimits();
    expect((await start({ did: "did:key:nope" })).status).toBe(400);
    process.env.ISSUEYARD_CONNECT_URL = " https://iy.acme.dev ";
    try {
      expect((await start()).body.connectUrl).toBe("https://iy.acme.dev");
    } finally {
      delete process.env.ISSUEYARD_CONNECT_URL;
    }
    for (let n = 2; n <= 20; n++) expect((await start()).status).toBe(201);
    const blocked = await start();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toContain("20 pairings");
  });
});
