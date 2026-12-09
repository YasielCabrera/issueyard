// The tl_* tools of 10 through the agent client the bridge runs, against an
// in-process Switchboard with the hosted auth settings. Agents are paired
// through the real routes, with each member's delegation issued by the
// Renown double.
import {
  actionSignerIdentity,
  actionSigningTarget,
} from "@powerhousedao/shared/document-model";
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import { generateId, type Action } from "document-model";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import catalog from "../../packages/agent-client/src/tools.json" with { type: "json" };
import attachmentGuard from "../../hosts/switchboard/plugins/attachment-guard.js";
import { Ajv } from "ajv";
import { Initiative } from "../../document-models/initiative/index.js";
import { initiativePolicy } from "../../document-models/initiative/policy.js";
import { Project } from "../../document-models/project/index.js";
import { toolsAt } from "../../packages/agent-client/src/schema.js";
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
  tracker = await startTracker({
    plugins: {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
    },
  });
  restore = useRenownDouble(tracker);
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "acme");
  await tracker.createProject(alice, workspace, "TL");
  agent = await paired(alice, { label: "Claude Code on alice-laptop" });
}, 240_000);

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
  }, 60_000);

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

/** A write the bot signs, as github-sync would. */
async function asBot(documentId: string, action: Action) {
  const job = await tracker.switchboard.client.write.execute(
    documentId,
    "main",
    [action],
  );
  await job.readable;
}

type ProjectState = {
  statuses: { id: string; name: string; category: string }[];
};
type TicketState = {
  title: string;
  priority: string;
  statusId: string;
  labelIds: string[];
  comments: { body: string }[];
  publishRequest: { repositoryId: string } | null;
};

describe("GitHub and the posting switch", () => {
  let projectId: string;
  let statuses: ProjectState["statuses"];
  const repositories: Record<"TWO_WAY" | "IMPORT" | "OFF", string> = {
    TWO_WAY: "",
    IMPORT: "",
    OFF: "",
  };
  const statusNamed = (name: string) =>
    statuses.find((status) => status.name === name)!.id;
  let githubIssues = 0;

  /** A ticket linked to a GitHub issue of the repository, tracked, signed by the bot. */
  async function tracked(syncMode: keyof typeof repositories) {
    const title = `Tracked in ${syncMode}`;
    const id = await tracker.createTicket(workspace, projectId, title);
    githubIssues += 1;
    await asBot(
      id,
      Ticket.actions.linkGithubIssue({
        repositoryId: repositories[syncMode],
        githubRepoId: { TWO_WAY: 901, IMPORT: 902, OFF: 903 }[syncMode],
        owner: "acme",
        name: syncMode.toLowerCase(),
        number: githubIssues,
        nodeId: `I_${githubIssues}`,
        url: `https://github.com/acme/${syncMode.toLowerCase()}/issues/${githubIssues}`,
        state: "OPEN",
        stateReason: null,
        author: "octocat",
        remoteUpdatedAt: new Date().toISOString(),
        base: {
          title,
          bodyHash: "",
          labels: [],
          assignees: [],
          state: "OPEN",
        },
        keep: "LOCAL",
        remote: {
          title,
          description: "",
          labelIds: [],
          assignees: [],
          statusId: statusNamed("Todo"),
        },
        at: new Date().toISOString(),
      }),
    );
    return id;
  }

  beforeAll(async () => {
    projectId = await tracker.createProject(alice, workspace, "GH");
    statuses = (await globalState<ProjectState>(projectId)).statuses;
    await asBot(
      projectId,
      Project.actions.createLabel({
        id: generateId(),
        name: "Bug",
        color: "#ff0000",
        at: new Date().toISOString(),
      }),
    );
    // No workspace connection: github-sync sends nothing for these.
    for (const [index, syncMode] of (
      ["TWO_WAY", "IMPORT", "OFF"] as const
    ).entries()) {
      repositories[syncMode] = generateId();
      await asBot(
        projectId,
        Project.actions.addRepository({
          repository: {
            id: repositories[syncMode],
            host: "github.com",
            owner: "acme",
            name: syncMode.toLowerCase(),
            githubRepoId: 901 + index,
            connectionId: "no-connection",
            syncMode,
            intakeStatusId: statusNamed("Todo"),
            importClosedSince: null,
            isDefault: syncMode === "TWO_WAY",
            publishNewTickets: true,
          },
          at: new Date().toISOString(),
        }),
      );
    }
  }, 60_000);

  // AC 10-7
  it("keeps an agent from moving a GitHub ticket across the closed line", async () => {
    const ticket = await tracked("TWO_WAY");
    const done = await callChecked(agent, "tl_ticket_update", {
      ticket,
      status: "Done",
    });
    expect(errorOf(done)).toMatchObject({
      code: "denied",
      details: { reason: "github_closed_line" },
    });
    const review = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_update", {
        ticket,
        status: "In Review",
      }),
    );
    expect(review.ticket.status.name).toBe("In Review");
    expect(review.failed).toEqual([]);
  }, 60_000);

  // AC 10-8
  // AC 08-41
  // AC 14-19
  it("refuses synced fields of a tracked two-way ticket while the switch is off, and allows the rest", async () => {
    const twoWay = await tracked("TWO_WAY");
    const refused = await callChecked(agent, "tl_ticket_update", {
      ticket: twoWay,
      title: "Renamed by the agent",
      priority: "high",
    });
    expect(errorOf(refused)).toMatchObject({
      code: "denied",
      details: { reason: "github_posting", fields: ["title"] },
    });
    const kept = await globalState<TicketState>(twoWay);
    expect(kept.title).toBe("Tracked in TWO_WAY");
    expect(kept.priority).toBe("NONE");

    const native = await tracker.createTicket(workspace, projectId, "Native");
    for (const ticket of [native, await tracked("OFF")]) {
      const result = structured<WriteResult>(
        await callChecked(agent, "tl_ticket_update", {
          ticket,
          title: "Renamed by the agent",
          priority: "high",
        }),
      );
      expect(result.ticket.title).toBe("Renamed by the agent");
      expect(result.failed).toEqual([]);
    }

    const imported = await tracked("IMPORT");
    const label = await callChecked(agent, "tl_ticket_update", {
      ticket: imported,
      addLabels: ["Bug"],
    });
    expect(structured<WriteResult>(label).failed).toEqual([]);
    expect(
      errorOf(
        await callChecked(agent, "tl_ticket_update", {
          ticket: imported,
          title: "Renamed by the agent",
        }),
      ),
    ).toMatchObject({
      code: "denied",
      details: { reason: "import_read_only" },
    });

    expect(
      errorOf(
        await callChecked(agent, "tl_comment_add", {
          ticket: twoWay,
          body: "Posted to the issue",
          internal: false,
        }),
      ),
    ).toMatchObject({ code: "denied", details: { reason: "github_posting" } });
    await callChecked(agent, "tl_comment_add", {
      ticket: twoWay,
      body: "Only here",
      internal: true,
    });
    expect(
      (await globalState<TicketState>(twoWay)).comments.map((c) => c.body),
    ).toEqual(["Only here"]);
  }, 60_000);

  // AC 10-9
  // AC 08-41
  it("leaves a new ticket unpublished while the switch is off, and publishes it with the switch on", async () => {
    type Created = WriteResult & {
      published: boolean;
      publishReason?: string;
    };
    const quiet = structured<Created>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Not on GitHub",
        project: "GH",
      }),
    );
    expect(quiet).toMatchObject({
      published: false,
      publishReason: "github_posting",
    });
    expect(
      (await globalState<TicketState>(quiet.ticket.id)).publishRequest,
    ).toBeNull();

    const before = (await callChecked(agent, "tl_ticket_list", {
      project: "GH",
    })) as { structuredContent?: { tickets: unknown[] } };
    const explicit = await callChecked(agent, "tl_ticket_create", {
      title: "Asked to publish",
      project: "GH",
      publish: true,
    });
    expect(errorOf(explicit)).toMatchObject({
      code: "denied",
      details: { reason: "github_posting" },
    });
    const after = (await callChecked(agent, "tl_ticket_list", {
      project: "GH",
    })) as { structuredContent?: { tickets: unknown[] } };
    expect(after.structuredContent?.tickets.length).toBe(
      before.structuredContent?.tickets.length,
    );

    const poster = await paired(alice, {
      label: "Claude Code that posts",
      mayPostToGitHub: true,
    });
    const published = structured<Created>(
      await callChecked(poster, "tl_ticket_create", {
        title: "On GitHub",
        project: "GH",
      }),
    );
    expect(published.published).toBe(true);
    expect(published.publishReason).toBeUndefined();
    expect(
      (await globalState<TicketState>(published.ticket.id)).publishRequest,
    ).toMatchObject({ repositoryId: repositories.TWO_WAY });
  }, 60_000);
});

describe("tickets in full", () => {
  // AC 10-1
  it("return comment threads with their replies, and estimates with two decimals", async () => {
    const created = structured<WriteResult & { ticket: { estimate: number } }>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Threads",
        project: "TL",
        estimate: 2.5,
      }),
    );
    expect(created.ticket.estimate).toBe(2.5);
    const ticket = created.ticket.id;
    await callChecked(agent, "tl_comment_add", { ticket, body: "First" });
    const [first] = (await globalState<{ comments: { id: string }[] }>(ticket))
      .comments;
    await callChecked(agent, "tl_comment_add", {
      ticket,
      body: "A reply",
      parentCommentId: first.id,
    });
    const read = structured<{
      comments: { body: string; replies: { body: string }[] }[];
    }>(await callChecked(agent, "tl_ticket_get", { ticket }));
    expect(read.comments).toEqual([
      expect.objectContaining({
        body: "First",
        replies: [expect.objectContaining({ body: "A reply" })],
      }),
    ]);
    const updated = structured<WriteResult & { ticket: { estimate: number } }>(
      await callChecked(agent, "tl_ticket_update", { ticket, estimate: 0.25 }),
    );
    expect(updated.ticket.estimate).toBe(0.25);
  }, 60_000);

  it("upload a file a write names and place it in the text by its alias", async () => {
    const bytes = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 7,
    ]);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const path = join(mkdtempSync(join(tmpdir(), "tl-upload-")), "shot.png");
    writeFileSync(path, bytes);
    const created = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_create", {
        title: "With a screenshot",
        project: "TL",
        description: "See ![shot](attachment-alias://shot)",
        attachments: [{ path, alias: "shot" }],
      }),
    );
    expect(created.failed).toEqual([]);
    type Stored = {
      description: string;
      attachments: { ref: string; name: string; mimeType: string }[];
    };
    const state = await globalState<Stored>(created.ticket.id);
    expect(state.attachments).toEqual([
      expect.objectContaining({
        ref: `attachment://v1:${hash}`,
        name: "shot.png",
        mimeType: "image/png",
      }),
    ]);
    expect(state.description).toBe(`See ![shot](attachment://v1:${hash})`);
    const download = await until(
      async () =>
        fetch(
          `${tracker.switchboard.url}/attachments/${hash}?documentId=${created.ticket.id}`,
          { headers: { authorization: `Bearer ${await alice.bearerToken()}` } },
        ),
      (response) => response.status === 200,
      10_000,
    );
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);

    // The same bytes again: nothing to upload, and the ticket keeps one entry.
    const again = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_update", {
        ticket: created.ticket.id,
        attachments: [{ path }],
      }),
    );
    expect(again.failed).toEqual([]);
    expect(
      (await globalState<Stored>(created.ticket.id)).attachments,
    ).toHaveLength(1);
  }, 60_000);
});

describe("cycles and initiatives", () => {
  type Planned = Summary & {
    cycle?: { id: string; name: string };
    initiative?: { id: string; title: string };
  };
  const iso = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  let projectId: string;
  let initiativeId: string;
  const cycleIds: Record<string, string> = {};

  async function createInitiative(
    title: string,
    projectIds: string[],
  ): Promise<string> {
    const draft = await tracker.switchboard.client.read.newDocument(
      "ticket-landia/initiative",
      {
        initialState: {
          auth: initiativePolicy(workspace.rosters, workspace.botAddress),
        },
      },
    );
    const added = await tracker.switchboard.client.write.drives.addFile(
      workspace.driveId,
      draft,
    );
    await added.readable;
    await asBot(
      added.documentId,
      Initiative.actions.initInitiative({
        title,
        projectIds,
        revisionId: generateId(),
        at: new Date().toISOString(),
      }),
    );
    return added.documentId;
  }

  beforeAll(async () => {
    projectId = await tracker.createProject(alice, workspace, "PL");
    const cycles: [string, string, string, string][] = [
      ["current", "Sprint 1", iso(-3), iso(10)],
      ["next", "Sprint 2", iso(11), iso(24)],
      ["dup1", "Twin", iso(40), iso(45)],
      ["dup2", "TWIN", iso(50), iso(55)],
    ];
    for (const [key, name, startDate, endDate] of cycles) {
      cycleIds[key] = generateId();
      await asBot(
        projectId,
        Project.actions.addCycle({
          id: cycleIds[key],
          name,
          startDate,
          endDate,
          at: new Date().toISOString(),
        }),
      );
    }
    initiativeId = await createInitiative("Launch", [projectId]);
    await until(
      () =>
        agent.client.callTool("tl_ticket_list", {
          project: "PL",
          initiative: initiativeId,
        }),
      (result) => !result.isError,
      15_000,
    );
  }, 60_000);

  // AC 10-23
  it("set a ticket's cycle and initiative, list the current cycle's tickets and describe the cycles of the project", async () => {
    const inCycle = structured<WriteResult & { ticket: Planned }>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Planned",
        project: "PL",
        cycle: "sprint 1",
      }),
    );
    expect(inCycle.failed).toEqual([]);
    expect(inCycle.ticket.cycle).toEqual({
      id: cycleIds.current,
      name: "Sprint 1",
    });
    const outside = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Unplanned",
        project: "PL",
      }),
    );

    const current = structured<{ tickets: Planned[] }>(
      await callChecked(agent, "tl_ticket_list", {
        project: "PL",
        cycle: "current",
      }),
    );
    expect(current.tickets.map((ticket) => ticket.id)).toEqual([
      inCycle.ticket.id,
    ]);
    const everywhere = structured<{ tickets: Planned[] }>(
      await callChecked(agent, "tl_ticket_list", {
        project: "*",
        cycle: "current",
      }),
    );
    expect(everywhere.tickets.map((ticket) => ticket.id)).toEqual([
      inCycle.ticket.id,
    ]);

    const moved = structured<WriteResult & { ticket: Planned }>(
      await callChecked(agent, "tl_ticket_update", {
        ticket: outside.ticket.id,
        cycle: cycleIds.next,
        initiative: initiativeId,
      }),
    );
    expect(moved.failed).toEqual([]);
    expect(moved.ticket.cycle).toEqual({ id: cycleIds.next, name: "Sprint 2" });
    expect(moved.ticket.initiative).toEqual({
      id: initiativeId,
      title: "Launch",
    });
    const byInitiative = structured<{ tickets: Planned[] }>(
      await callChecked(agent, "tl_ticket_list", {
        project: "PL",
        initiative: initiativeId,
      }),
    );
    expect(byInitiative.tickets.map((ticket) => ticket.id)).toEqual([
      outside.ticket.id,
    ]);
    const cleared = structured<WriteResult & { ticket: Planned }>(
      await callChecked(agent, "tl_ticket_update", {
        ticket: outside.ticket.id,
        cycle: null,
        initiative: null,
      }),
    );
    expect(cleared.ticket.cycle).toBeUndefined();
    expect(cleared.ticket.initiative).toBeUndefined();

    const project = structured<{
      cycles: { id: string; name: string; state: string }[];
    }>(await callChecked(agent, "tl_project_get", { project: "PL" }));
    expect(project.cycles.map((cycle) => [cycle.name, cycle.state])).toEqual([
      ["Sprint 1", "active"],
      ["Sprint 2", "upcoming"],
      ["Twin", "upcoming"],
      ["TWIN", "upcoming"],
    ]);
  }, 60_000);

  // AC 10-23
  it("refuse a cycle name that two cycles share or nobody has, and an unknown initiative", async () => {
    const ticket = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Refusals",
        project: "PL",
      }),
    ).ticket.id;
    const ambiguous = errorOf(
      await agent.client.callTool("tl_ticket_update", {
        ticket,
        cycle: "twin",
      }),
    );
    expect(ambiguous.code).toBe("ambiguous_reference");
    expect(ambiguous.details.candidates).toHaveLength(2);
    expect(
      errorOf(
        await agent.client.callTool("tl_ticket_update", {
          ticket,
          cycle: "Sprint 99",
        }),
      ),
    ).toMatchObject({ code: "not_found", details: { kind: "cycle" } });
    expect(
      errorOf(
        await agent.client.callTool("tl_ticket_update", {
          ticket,
          initiative: generateId(),
        }),
      ),
    ).toMatchObject({ code: "not_found", details: { kind: "initiative" } });
  }, 60_000);

  // AC 09-13
  it("refuse an initiative that doesn't link the ticket's project, because agents can't manage initiatives", async () => {
    const unlinked = await createInitiative("Elsewhere", []);
    await until(
      () =>
        agent.client.callTool("tl_ticket_list", {
          project: "PL",
          initiative: unlinked,
        }),
      (result) => !result.isError,
      15_000,
    );
    const created = errorOf(
      await agent.client.callTool("tl_ticket_create", {
        title: "Unlinked",
        project: "PL",
        initiative: unlinked,
      }),
    );
    expect(created).toMatchObject({
      code: "denied",
      details: { reason: "initiative_not_linked", kind: "initiative" },
    });
    const ticket = structured<WriteResult>(
      await callChecked(agent, "tl_ticket_create", {
        title: "Stays out",
        project: "PL",
      }),
    ).ticket.id;
    expect(
      errorOf(
        await agent.client.callTool("tl_ticket_update", {
          ticket,
          initiative: unlinked,
        }),
      ),
    ).toMatchObject({ code: "denied" });
    const read = structured<Planned>(
      await callChecked(agent, "tl_ticket_get", { ticket }),
    );
    expect(read.id).toBe(ticket);
    expect(read.initiative).toBeUndefined();
  }, 60_000);

  // AC 10-23
  it("are invalid_input on an M4 server, whose catalog has no cycle or initiative parameter", () => {
    const ajv = new Ajv({ strict: false });
    const m4 = new Map(
      toolsAt(4).map((tool) => [tool.name, ajv.compile(tool.inputSchema)]),
    );
    const m5 = new Map(
      toolsAt(5).map((tool) => [tool.name, ajv.compile(tool.inputSchema)]),
    );
    const calls: [string, Record<string, unknown>][] = [
      ["tl_ticket_list", { project: "PL", cycle: "current" }],
      ["tl_ticket_list", { project: "PL", initiative: "x" }],
      ["tl_ticket_create", { title: "t", cycle: "Sprint 1" }],
      ["tl_ticket_update", { ticket: "t", cycle: null }],
      ["tl_ticket_update", { ticket: "t", initiative: "x" }],
    ];
    for (const [name, args] of calls) {
      expect(m5.get(name)!(args)).toBe(true);
      const validate = m4.get(name)!;
      expect(validate(args)).toBe(false);
      expect(validate.errors?.[0]?.keyword).toBe("additionalProperties");
    }
  });
});
