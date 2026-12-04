// The tl_* tools of 10 through the agent client the bridge runs, against an
// in-process Switchboard with the hosted auth settings. Agents are paired
// through the real routes, with each member's delegation issued by the
// Renown double.
import {
  actionSignerIdentity,
  actionSigningTarget,
} from "@powerhousedao/shared/document-model";
import type { Action } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import catalog from "../../packages/agent-client/src/tools.json" with { type: "json" };
import { Ticket } from "../../document-models/ticket/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  callChecked,
  errorOf,
  pairAgent,
  structured,
  useRenownDouble,
  type PairedAgent,
} from "../harness/agents/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

type Summary = {
  id: string;
  ref: string;
  title: string;
  status: { id: string; name: string; category: string };
  agent?: { label: string };
  linkCount: number;
};
type WriteResult = {
  ticket: Summary;
  applied: { operation: string; documentId: string }[];
  failed: {
    operation: string;
    documentId: string;
    code: string;
    message: string;
  }[];
};

let tracker: Tracker;
let restore: () => void;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let agent: PairedAgent;
const agents: PairedAgent[] = [];

async function paired(
  member: TestIdentity,
  options: Parameters<typeof pairAgent>[3] = {},
) {
  const made = await pairAgent(tracker, workspace, member, options);
  agents.push(made);
  return made;
}

async function member(name: string) {
  const identity = await tracker.identity(name);
  await tracker.addMember(workspace, identity);
  return identity;
}

async function globalState<T>(id: string): Promise<T> {
  const document = await tracker.switchboard.client.read.get(id);
  return (document.state as unknown as { global: T }).global;
}

/** A member's own signed write, as Connect sends it. */
async function asMember(
  identity: TestIdentity,
  documentId: string,
  action: Action,
) {
  const signature = await identity.signer.signAction(
    action,
    actionSigningTarget(action, documentId, "main"),
  );
  const signed = {
    ...action,
    context: {
      signer: {
        ...actionSignerIdentity(identity.signer),
        signatures: [signature],
      },
    },
  } as Action;
  const job = await tracker.switchboard.client.write.execute(
    documentId,
    "main",
    [signed],
  );
  await job.readable;
}

beforeAll(async () => {
  tracker = await startTracker();
  restore = useRenownDouble(tracker);
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "acme");
  await tracker.createProject(alice, workspace, "TL");
  agent = await paired(alice, { label: "Claude Code on alice-laptop" });
}, 60_000);

afterAll(async () => {
  for (const made of agents) made.dispose();
  restore?.();
  await tracker?.stop();
}, 30_000);

describe("tools/list", () => {
  // AC 10-1
  // AC 17-10
  it("equals tools.json for a tickets session", async () => {
    const answer = await agent.rpc("tools/list");
    expect(answer.status).toBe(200);
    expect((answer.body.result as { tools: unknown }).tools).toEqual(
      catalog.tools,
    );
  });

  // AC 10-5
  it("lists no write tool to a read-only session, which is denied writes", async () => {
    const reader = await paired(await member("bob"), { access: "read-only" });
    const listed = (await reader.rpc("tools/list")).body.result as {
      tools: { name: string; annotations: { readOnlyHint: boolean } }[];
    };
    expect(listed.tools.length).toBeGreaterThan(0);
    expect(listed.tools.every((tool) => tool.annotations.readOnlyHint)).toBe(
      true,
    );
    expect(listed.tools.map((tool) => tool.name)).not.toContain(
      "tl_ticket_create",
    );
    const write = await reader.client.callTool("tl_ticket_create", {
      title: "Nope",
      project: "TL",
    });
    expect(errorOf(write)).toMatchObject({
      code: "denied",
      details: { reason: "access_level" },
    });
    const read = await callChecked(reader, "tl_workspace_get");
    expect(structured<{ caller: { access: string } }>(read).caller.access).toBe(
      "read-only",
    );
  });
});

describe("writes", () => {
  // AC 10-3
  it("are operations signed by the agent's key for its member, never by the Switchboard", async () => {
    const created = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Signed by the agent",
        project: "TL",
      }),
    );
    expect(created.failed).toEqual([]);
    await callChecked(agent, "tl_comment_add", {
      ticket: created.ticket.id,
      body: "A note",
    });
    await callChecked(agent, "tl_ticket_update", {
      ticket: created.ticket.id,
      priority: "high",
    });
    const operations = await tracker.switchboard.client.read.getOperations(
      created.ticket.id,
      {
        branch: "main",
        scopes: ["global"],
      },
    );
    const written = operations.results.filter((operation) =>
      ["INIT_TICKET", "ADD_COMMENT", "SET_PRIORITY"].includes(
        operation.action.type,
      ),
    );
    expect(written.map((operation) => operation.action.type)).toEqual([
      "INIT_TICKET",
      "ADD_COMMENT",
      "SET_PRIORITY",
    ]);
    for (const operation of written) {
      const signer = operation.action.context?.signer;
      expect(signer?.user.address).toBe(alice.address);
      expect(signer?.app.key).toBe(agent.did);
      expect(signer?.app.key).not.toBe(tracker.switchboard.identity.appKey);
    }
  });

  // AC 10-11
  it("list what applied and what failed when a reducer refuses the second operation", async () => {
    const ticket = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Partly updated",
        project: "TL",
      }),
    ).ticket;
    const result = await callChecked(agent, "tl_ticket_update", {
      ticket: ticket.ref,
      title: "Renamed by the agent",
      startDate: "2027-02-10",
      dueDate: "2027-02-01",
    });
    expect(result.isError).toBeFalsy();
    const value = structured<WriteResult>(result);
    expect(value.applied).toEqual([
      { operation: "SET_TITLE", documentId: ticket.id },
    ]);
    expect(value.failed).toEqual([
      expect.objectContaining({
        operation: "SET_DATES",
        documentId: ticket.id,
        code: "invalid_input",
      }),
    ]);
    expect(value.ticket.title).toBe("Renamed by the agent");
  });

  // AC 10-13
  it("link a pull request by ref or URL under one closing key, and refuse other forms", async () => {
    const ticket = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Linked",
        project: "TL",
      }),
    ).ticket;
    const byRef = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_link", {
        ticket: ticket.ref,
        target: { kind: "pull_request", ref: "acme/api#30" },
      }),
    );
    expect(byRef.applied).toHaveLength(1);
    const byUrl = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_link", {
        ticket: ticket.ref,
        target: {
          kind: "pull_request",
          url: "https://github.com/acme/api/pull/30",
        },
      }),
    );
    expect(byUrl.applied).toEqual([]);
    expect(byUrl.ticket.linkCount).toBe(1);
    const state = await globalState<{
      links: { key: string; kind: string; closing: boolean | null }[];
    }>(ticket.id);
    expect(state.links).toEqual([
      expect.objectContaining({
        kind: "PULL_REQUEST",
        key: "github.com/acme/api#30",
        closing: true,
      }),
    ]);
    const wrong = await agent.client.callTool("tl_ticket_link", {
      ticket: ticket.ref,
      target: { kind: "pull_request", ref: "acme/api/30" },
    });
    expect(errorOf(wrong).code).toBe("invalid_input");
  });
});

describe("plans", () => {
  // AC 10-10
  it("refuse a body change against an old revision and change nothing", async () => {
    const ticket = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Planned",
        project: "TL",
      }),
    ).ticket;
    const created = structured<{ plan: { id: string; revisionId: string } }>(
      await callChecked(agent, "tl_plan_create", {
        ticket: ticket.ref,
        title: "First plan",
        body: "Step one.",
      }),
    ).plan;
    const old = created.revisionId;
    const updated = structured<{ plan: { revisionId: string } }>(
      await callChecked(agent, "tl_plan_update", {
        plan: created.id,
        expectedRevision: old,
        body: "Step one.\n\nStep two.",
      }),
    ).plan;
    expect(updated.revisionId).not.toBe(old);
    const stale = errorOf(
      await agent.client.callTool("tl_plan_update", {
        plan: created.id,
        expectedRevision: old,
        body: "Something else",
      }),
    );
    expect(stale.code).toBe("stale_revision");
    expect(stale.details).toEqual({
      expected: old,
      actual: updated.revisionId,
    });
    const state = await globalState<{ body: string; revisionId: string }>(
      created.id,
    );
    expect(state).toMatchObject({
      body: "Step one.\n\nStep two.",
      revisionId: updated.revisionId,
    });
  });
});

describe("the agent field", () => {
  // AC 10-19
  it("moves a Todo ticket to In Progress once, and a person's move back stays", async () => {
    const ticket = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Agent work",
        project: "TL",
        status: "Todo",
      }),
    ).ticket;
    expect(ticket.status.name).toBe("Todo");
    const set = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_set_agent", {
        ticket: ticket.ref,
        working: true,
        note: "on it",
      }),
    );
    expect(set.ticket.agent?.label).toContain("Claude Code on alice-laptop");
    const project = await globalState<{
      statuses: { id: string; name: string }[];
    }>((await globalState<{ projectId: string }>(ticket.id)).projectId);
    const named = (name: string) =>
      project.statuses.find((status) => status.name === name)!.id;
    const moved = await until(
      () => globalState<{ statusId: string }>(ticket.id),
      (state) => state.statusId === named("In Progress"),
      10_000,
    );
    expect(moved.statusId).toBe(named("In Progress"));
    await asMember(
      alice,
      ticket.id,
      Ticket.actions.setStatus({
        statusId: named("Todo"),
        sortKey: "a0",
        at: new Date().toISOString(),
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect((await globalState<{ statusId: string }>(ticket.id)).statusId).toBe(
      named("Todo"),
    );
    const operations = await tracker.switchboard.client.read.getOperations(
      ticket.id,
      {
        branch: "main",
        scopes: ["global"],
      },
    );
    const automatic = operations.results.filter(
      (operation) =>
        operation.action.type === "SET_STATUS" &&
        (operation.action.input as { reason?: string }).reason ===
          "AGENT_STARTED",
    );
    expect(automatic).toHaveLength(1);
  });
});

describe("rate limits", () => {
  // AC 10-12
  it("refuse the 61st write and the 61st search of a minute, and a 201-character query", async () => {
    const dave = await member("dave");
    const rater = await paired(dave);
    const ticket = structured<WriteResult>(
      await callChecked(rater, "tl_ticket_create", {
        title: "Rated",
        project: "TL",
      }),
    ).ticket;
    const prepare = () =>
      rater.rpc("tools/call", {
        name: "tl_ticket_set_agent",
        arguments: { ticket: ticket.id, working: true },
      });
    // The create above was the first write of the minute.
    for (let call = 2; call <= 60; call++) {
      const answer = await prepare();
      expect(
        (answer.body.result as { isError?: boolean }).isError,
        `write ${call}`,
      ).toBeFalsy();
    }
    const refused = (await prepare()).body.result as {
      structuredContent: Record<string, unknown>;
    };
    expect(refused.structuredContent).toMatchObject({
      code: "rate_limited",
      details: { bucket: "writes", retryAfter: expect.any(Number) as number },
    });

    const search = () => rater.client.callTool("tl_search", { query: "Rated" });
    for (let call = 1; call <= 60; call++)
      expect((await search()).isError, `search ${call}`).toBeFalsy();
    expect(errorOf(await search())).toMatchObject({
      code: "rate_limited",
      details: { bucket: "search", retryAfter: expect.any(Number) as number },
    });
    const long = await agent.client.callTool("tl_search", {
      query: "x".repeat(201),
    });
    expect(errorOf(long)).toMatchObject({
      code: "invalid_input",
      details: { field: "query" },
    });
  });

  // AC 14-18
  it("weighs a search by its page: 60 pages of 20 fill a minute, 300 pages of 5 fit", async () => {
    const large = await paired(await member("carol"));
    for (let call = 1; call <= 60; call++)
      expect(
        (
          await large.client.callTool("tl_search", {
            query: "ticket",
            limit: 20,
          })
        ).isError,
      ).toBeFalsy();
    expect(
      errorOf(
        await large.client.callTool("tl_search", {
          query: "ticket",
          limit: 20,
        }),
      ).code,
    ).toBe("rate_limited");
    const small = await paired(await member("erin"));
    for (let call = 1; call <= 300; call++)
      expect(
        (
          await small.client.callTool("tl_search", {
            query: "ticket",
            limit: 5,
          })
        ).isError,
        `search ${call}`,
      ).toBeFalsy();
    const long = await small.client.callTool("tl_search", {
      query: "y".repeat(201),
    });
    expect(errorOf(long).code).toBe("invalid_input");
  }, 60_000);
});
