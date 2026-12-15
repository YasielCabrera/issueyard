// The iy_* tools of 10 through the agent client the bridge runs, against an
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
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import catalog from "../../packages/agent-client/src/tools.json" with { type: "json" };
import attachmentGuard from "../../hosts/switchboard/plugins/attachment-guard.js";
import { Ajv } from "ajv";
import { Initiative } from "../../document-models/initiative/index.js";
import { initiativePolicy } from "../../document-models/initiative/policy.js";
import { Project } from "../../document-models/project/index.js";
import { defaultLabelColor } from "../../processors/agent-gateway/label-tools.js";
import {
  outputErrors,
  toolsAt,
} from "../../packages/agent-client/src/schema.js";
import {
  AgentClient,
  type ClientSettings,
  type ToolResult,
} from "../../packages/agent-client/src/index.js";
import { Issue } from "../../document-models/issue/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { DB as GatewayDB } from "../../processors/agent-gateway/schema.js";
import {
  checkResult,
  checkedClient,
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
  url: string;
  title: string;
  status: { id: string; name: string; category: string };
  agent?: { label: string };
  agents?: {
    label: string;
    state: string;
    tool?: string;
    host?: string;
    sessionId?: string;
    note?: string;
    startedAt: string;
    finishedAt?: string;
  }[];
  linkCount: number;
};
type WriteResult = {
  issue: Summary;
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

const ROUTES = join(import.meta.dirname, "../../ui/routes");

/**
 * The id of the Connect route under ui/routes that serves `pathname`: pathless
 * `_` segments match nothing, `$param` matches one segment, and the route with
 * the most static segments wins, as in TanStack Router.
 */
function routeOf(pathname: string): string | undefined {
  const ids = readdirSync(ROUTES, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .flatMap((file) => {
      const id = /createFileRoute\(\s*"([^"]+)"/.exec(
        readFileSync(join(ROUTES, file), "utf8"),
      )?.[1];
      return id ? [id] : [];
    });
  const wanted = pathname.split("/").filter(Boolean);
  const matches = ids.filter((id) => {
    const parts = id.split("/").filter((part) => part && !part.startsWith("_"));
    return (
      parts.length === wanted.length &&
      parts.every((part, i) => part.startsWith("$") || part === wanted[i])
    );
  });
  const statics = (id: string) =>
    id.split("/").filter((part) => part && !/^[_$]/.test(part)).length;
  return matches.sort((a, b) => statics(b) - statics(a))[0];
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
  await tracker.createProject(alice, workspace, "IY");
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
  it("equals tools.json for an issues session", async () => {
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
    // AC 10-37
    expect(listed.tools.map((tool) => tool.name)).not.toContain(
      "iy_issue_create",
    );
    expect(listed.tools.map((tool) => tool.name)).not.toContain(
      "iy_label_create",
    );
    const write = await reader.client.callTool("iy_issue_create", {
      title: "Nope",
      project: "IY",
    });
    expect(errorOf(write)).toMatchObject({
      code: "denied",
      details: { reason: "access_level" },
    });
    const read = await reader.client.callTool("iy_workspace_get", {});
    expect(structured<{ caller: { access: string } }>(read).caller.access).toBe(
      "read-only",
    );
  });
});

describe("writes", () => {
  // AC 10-3
  it("are operations signed by the agent's key for its member, never by the Switchboard", async () => {
    const created = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "Signed by the agent",
        project: "IY",
      }),
    );
    expect(created.failed).toEqual([]);
    await agent.client.callTool("iy_comment_add", {
      issue: created.issue.id,
      body: "A note",
    });
    await agent.client.callTool("iy_issue_update", {
      issue: created.issue.id,
      priority: "high",
    });
    const operations = await tracker.switchboard.client.read.getOperations(
      created.issue.id,
      {
        branch: "main",
        scopes: ["global"],
      },
    );
    const written = operations.results.filter((operation) =>
      ["INIT_ISSUE", "ADD_COMMENT", "SET_PRIORITY"].includes(
        operation.action.type,
      ),
    );
    expect(written.map((operation) => operation.action.type)).toEqual([
      "INIT_ISSUE",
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
    const issue = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "Partly updated",
        project: "IY",
      }),
    ).issue;
    const result = await agent.client.callTool("iy_issue_update", {
      issue: issue.ref,
      title: "Renamed by the agent",
      startDate: "2027-02-10",
      dueDate: "2027-02-01",
    });
    expect(result.isError).toBeFalsy();
    const value = structured<WriteResult>(result);
    expect(value.applied).toEqual([
      { operation: "SET_TITLE", documentId: issue.id },
    ]);
    expect(value.failed).toEqual([
      expect.objectContaining({
        operation: "SET_DATES",
        documentId: issue.id,
        code: "invalid_input",
      }),
    ]);
    expect(value.issue.title).toBe("Renamed by the agent");
  });

  // AC 10-13
  it("link a pull request by ref or URL under one closing key, and refuse other forms", async () => {
    const issue = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "Linked",
        project: "IY",
      }),
    ).issue;
    const byRef = structured<WriteResult>(
      await agent.client.callTool("iy_issue_link", {
        issue: issue.ref,
        target: { kind: "pull_request", ref: "acme/api#30" },
      }),
    );
    expect(byRef.applied).toHaveLength(1);
    const byUrl = structured<WriteResult>(
      await agent.client.callTool("iy_issue_link", {
        issue: issue.ref,
        target: {
          kind: "pull_request",
          url: "https://github.com/acme/api/pull/30",
        },
      }),
    );
    expect(byUrl.applied).toEqual([]);
    expect(byUrl.issue.linkCount).toBe(1);
    const state = await globalState<{
      links: { key: string; kind: string; closing: boolean | null }[];
    }>(issue.id);
    expect(state.links).toEqual([
      expect.objectContaining({
        kind: "PULL_REQUEST",
        key: "github.com/acme/api#30",
        closing: true,
      }),
    ]);
    const wrong = await agent.client.callTool("iy_issue_link", {
      issue: issue.ref,
      target: { kind: "pull_request", ref: "acme/api/30" },
    });
    expect(errorOf(wrong).code).toBe("invalid_input");
  });

  // AC 10-39
  it("take a priority and an unlink kind only from their fixed sets, and name the set otherwise", async () => {
    const issue = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "Prioritized",
        project: "IY",
      }),
    ).issue;
    const set = structured<{ issue: { priority: string } }>(
      await agent.client.callTool("iy_issue_update", {
        issue: issue.ref,
        priority: "high",
      }),
    );
    expect(set.issue.priority).toBe("high");

    const priorities = ["urgent", "high", "medium", "low", "none"];
    for (const priority of ["p1", "High"]) {
      const refused = errorOf(
        await agent.client.callTool("iy_issue_update", {
          issue: issue.ref,
          priority,
        }),
      );
      expect(refused).toMatchObject({
        code: "invalid_input",
        details: { field: "priority", allowed: priorities },
      });
      for (const value of priorities) expect(refused.message).toContain(value);
    }
    expect((await globalState<{ priority: string }>(issue.id)).priority).toBe(
      "HIGH",
    );

    const kinds = ["pull_request", "github_issue", "branch", "url"];
    const unlink = errorOf(
      await agent.client.callTool("iy_issue_unlink", {
        issue: issue.ref,
        kind: "commit",
        key: "abc123",
      }),
    );
    expect(unlink).toMatchObject({
      code: "invalid_input",
      details: { field: "kind", allowed: kinds },
    });
    for (const kind of kinds) expect(unlink.message).toContain(kind);
  });
});

describe("plans", () => {
  // AC 10-10
  it("refuse a body change against an old revision and change nothing", async () => {
    const issue = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "Planned",
        project: "IY",
      }),
    ).issue;
    const created = structured<{ plan: { id: string; revisionId: string } }>(
      await agent.client.callTool("iy_plan_create", {
        issue: issue.ref,
        title: "First plan",
        body: "Step one.",
      }),
    ).plan;
    const old = created.revisionId;
    const updated = structured<{ plan: { revisionId: string } }>(
      await agent.client.callTool("iy_plan_update", {
        plan: created.id,
        expectedRevision: old,
        body: "Step one.\n\nStep two.",
      }),
    ).plan;
    expect(updated.revisionId).not.toBe(old);
    const stale = errorOf(
      await agent.client.callTool("iy_plan_update", {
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
  it("moves a Todo issue to In Progress once, and a person's move back stays", async () => {
    const issue = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "Agent work",
        project: "IY",
        status: "Todo",
      }),
    ).issue;
    expect(issue.status.name).toBe("Todo");
    const set = structured<WriteResult>(
      await agent.client.callTool("iy_issue_set_agent", {
        issue: issue.ref,
        working: true,
        note: "on it",
      }),
    );
    expect(set.issue.agent?.label).toContain("Claude Code on alice-laptop");
    const project = await globalState<{
      statuses: { id: string; name: string }[];
    }>((await globalState<{ projectId: string }>(issue.id)).projectId);
    const named = (name: string) =>
      project.statuses.find((status) => status.name === name)!.id;
    const moved = await until(
      () => globalState<{ statusId: string }>(issue.id),
      (state) => state.statusId === named("In Progress"),
      10_000,
    );
    expect(moved.statusId).toBe(named("In Progress"));
    await asMember(
      alice,
      issue.id,
      Issue.actions.setStatus({
        statusId: named("Todo"),
        sortKey: "a0",
        at: new Date().toISOString(),
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect((await globalState<{ statusId: string }>(issue.id)).statusId).toBe(
      named("Todo"),
    );
    const operations = await tracker.switchboard.client.read.getOperations(
      issue.id,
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

  // AC 10-65, AC 10-66, AC 10-67, AC 10-68
  it("keeps each session with its tool, computer and folder, and finishes only its own", async () => {
    // An agent of its own, so these writes don't fill the shared agent's minute.
    const worker = await paired(await member("gina"));
    const issue = structured<WriteResult>(
      await worker.client.callTool("iy_issue_create", {
        title: "Two sessions",
        project: "IY",
      }),
    ).issue;
    const origin = {
      origin: {
        client: "claude-code",
        host: "alice-mac",
        cwd: "/Users/alice/app",
      },
    };
    const set = (args: Record<string, unknown>) =>
      worker.client.callTool(
        "iy_issue_set_agent",
        { issue: issue.ref, ...args },
        origin,
      );
    structured<WriteResult>(
      await set({ working: true, note: "first", session: { id: "s-1" } }),
    );
    const second = structured<WriteResult>(
      await set({
        working: true,
        session: {
          id: "s-2",
          tool: "Vetra Code",
          url: "vetra://threads/env/t2",
        },
      }),
    ).issue;
    expect(second.agents).toEqual([
      expect.objectContaining({
        state: "working",
        tool: "claude-code",
        host: "alice-mac",
        sessionId: "s-1",
        note: "first",
      }),
      expect.objectContaining({
        state: "working",
        tool: "vetra-code",
        host: "alice-mac",
        sessionId: "s-2",
      }),
    ]);
    const finished = structured<WriteResult>(
      await set({ working: false, note: "done", session: { id: "s-1" } }),
    ).issue;
    expect(
      finished.agents?.map((row) => [row.sessionId, row.state, row.note]),
    ).toEqual([
      ["s-1", "finished", "done"],
      ["s-2", "working", undefined],
    ]);
    expect(finished.agent?.label).toBe(second.agents?.[1].label);
    const stored = await globalState<{
      agents: { sessionId: string; cwd: string | null; url: string | null }[];
    }>(issue.id);
    expect(
      stored.agents.map((row) => [row.sessionId, row.cwd, row.url]),
    ).toEqual([
      ["s-1", "/Users/alice/app", null],
      ["s-2", "/Users/alice/app", "vetra://threads/env/t2"],
    ]);
    // Nothing changes: no write. A finish of no working session: no write.
    const again = structured<WriteResult>(
      await set({ working: false, session: { id: "s-1" } }),
    );
    expect(again.applied).toEqual([]);
    expect(
      errorOf(
        await set({ working: true, session: { url: "file:///etc/passwd" } }),
      ),
    ).toMatchObject({
      code: "invalid_input",
      details: { field: "session.url" },
    });
    expect(
      errorOf(await set({ working: true, session: { id: "bad id; rm" } })),
    ).toMatchObject({
      code: "invalid_input",
      details: { field: "session.id" },
    });
  });

  // AC 10-71
  it("finishes every working session of its own without a session id, and the one without an id for an unknown id", async () => {
    const worker = await paired(await member("hana"));
    const issue = structured<WriteResult>(
      await worker.client.callTool("iy_issue_create", {
        title: "Finish them all",
        project: "IY",
      }),
    ).issue;
    const set = (args: Record<string, unknown>) =>
      worker.client.callTool("iy_issue_set_agent", {
        issue: issue.ref,
        ...args,
      });
    await set({ working: true, session: { id: "s-1" } });
    await set({ working: true, session: { id: "s-2" } });
    await set({ working: true, note: "no id" });
    const states = async () =>
      (
        await globalState<{
          agents: { sessionId: string | null; state: string }[];
        }>(issue.id)
      ).agents.map((row) => [row.sessionId, row.state]);
    structured<WriteResult>(
      await set({ working: false, session: { id: "unknown" } }),
    );
    expect(await states()).toEqual([
      ["s-1", "WORKING"],
      ["s-2", "WORKING"],
      [null, "FINISHED"],
    ]);
    const all = structured<WriteResult>(await set({ working: false }));
    expect(all.applied).toHaveLength(2);
    expect(await states()).toEqual([
      ["s-1", "FINISHED"],
      ["s-2", "FINISHED"],
      [null, "FINISHED"],
    ]);
  });

  /** Runs `body` with the clock `minutes` ahead, as every reader and writer in this process sees it. */
  async function later<T>(minutes: number, body: () => Promise<T>) {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + minutes * 60_000 });
    try {
      return await body();
    } finally {
      vi.useRealTimers();
    }
  }

  // AC 10-73, AC 10-74
  it("reads a session with no report for 30 minutes as finished, and a keepalive keeps a live one working", async () => {
    const worker = await paired(await member("jade"));
    const issue = structured<WriteResult>(
      await worker.client.callTool("iy_issue_create", {
        title: "Kept alive",
        project: "IY",
      }),
    ).issue;
    const origin = { client: "claude-code", host: "jade-mac", cwd: "/w" };
    const set = (args: Record<string, unknown>, keepalive = false) =>
      worker.client.callTool(
        "iy_issue_set_agent",
        { issue: issue.ref, ...args },
        { origin, keepalive },
      );
    structured<WriteResult>(
      await set({ working: true, note: "on it", session: { id: "s-1" } }),
    );
    const stored = async () =>
      (
        await globalState<{
          agents: {
            sessionId: string;
            state: string;
            updatedAt: string;
            note: string | null;
          }[];
        }>(issue.id)
      ).agents;
    const first = (await stored())[0];
    // A fresh session: the keepalive writes nothing.
    expect(
      structured<WriteResult>(
        await set({ working: true, session: { id: "s-1" } }, true),
      ).applied,
    ).toEqual([]);
    // 11 minutes on, it writes the row's own note again.
    await later(11, async () => {
      const kept = structured<WriteResult>(
        await set({ working: true, session: { id: "s-1" } }, true),
      );
      expect(kept.applied).toHaveLength(1);
    });
    const refreshed = (await stored())[0];
    expect(refreshed).toMatchObject({ state: "WORKING", note: "on it" });
    expect(Date.parse(refreshed.updatedAt)).toBeGreaterThan(
      Date.parse(first.updatedAt),
    );
    // A keepalive for a session that never worked starts nothing.
    expect(
      errorOf(await set({ working: true, session: { id: "s-2" } }, true)),
    ).toMatchObject({ code: "not_found", details: { kind: "agent_session" } });
    const listed = async (agent: string) =>
      structured<{ issues: { id: string }[] }>(
        await worker.client.callTool("iy_issue_list", { project: "IY", agent }),
      ).issues.map((entry) => entry.id);
    await until(
      () => listed("me"),
      (ids) => ids.includes(issue.id),
      15_000,
    );
    // 45 minutes on, the session reads finished at its last report, and the
    // keepalive doesn't revive it.
    await later(45, async () => {
      const read = structured<{ issue: Summary }>(
        await worker.client.callTool("iy_issue_get", { issue: issue.ref }),
      ).issue;
      expect(read.agent).toBeUndefined();
      // The list's agent filter reads the session as the summary does.
      expect(await listed("me")).not.toContain(issue.id);
      expect(await listed("any")).not.toContain(issue.id);
      expect(await listed("none")).toContain(issue.id);
      expect(read.agents).toEqual([
        expect.objectContaining({
          sessionId: "s-1",
          state: "finished",
          finishedAt: refreshed.updatedAt,
        }),
      ]);
      expect(
        errorOf(await set({ working: true, session: { id: "s-1" } }, true)),
      ).toMatchObject({ code: "not_found" });
      expect((await stored())[0]).toMatchObject({ state: "WORKING" });
      // The agent's own report resumes it.
      const resumed = structured<WriteResult>(
        await set({ working: true, note: "back", session: { id: "s-1" } }),
      ).issue;
      expect(resumed.agents).toEqual([
        expect.objectContaining({ state: "working", note: "back" }),
      ]);
      // A finished session isn't revived either.
      structured<WriteResult>(
        await set({ working: false, session: { id: "s-1" } }),
      );
      expect(
        errorOf(await set({ working: true, session: { id: "s-1" } }, true)),
      ).toMatchObject({ code: "not_found" });
    });
  }, 60_000);

  // AC 10-75
  it("finishes only the session the bridge names when it closes", async () => {
    const worker = await paired(await member("kim"));
    const issue = structured<WriteResult>(
      await worker.client.callTool("iy_issue_create", {
        title: "Two windows",
        project: "IY",
      }),
    ).issue;
    const set = (args: Record<string, unknown>, keepalive = false) =>
      worker.client.callTool(
        "iy_issue_set_agent",
        { issue: issue.ref, ...args },
        { keepalive },
      );
    await set({ working: true, session: { id: "s-1" } });
    await set({ working: true, session: { id: "s-2" } });
    await set({ working: true, note: "no id" });
    const states = async () =>
      (
        await globalState<{
          agents: { sessionId: string | null; state: string }[];
        }>(issue.id)
      ).agents.map((row) => [row.sessionId, row.state]);
    // For the bridge, an unknown id finishes nothing, and no id only the
    // session without one.
    expect(
      structured<WriteResult>(
        await set({ working: false, session: { id: "s-9" } }, true),
      ).applied,
    ).toEqual([]);
    expect(
      structured<WriteResult>(await set({ working: false }, true)).applied,
    ).toHaveLength(1);
    expect(
      structured<WriteResult>(
        await set({ working: false, session: { id: "s-1" } }, true),
      ).applied,
    ).toHaveLength(1);
    expect(await states()).toEqual([
      ["s-1", "FINISHED"],
      ["s-2", "WORKING"],
      [null, "FINISHED"],
    ]);
  });

  it("keeps a session's own tool when it reports again without one", async () => {
    const worker = await paired(await member("lou"));
    const issue = structured<WriteResult>(
      await worker.client.callTool("iy_issue_create", {
        title: "Vetra thread",
        project: "IY",
      }),
    ).issue;
    const set = (args: Record<string, unknown>) =>
      worker.client.callTool(
        "iy_issue_set_agent",
        { issue: issue.ref, ...args },
        { origin: { client: "claude-code" } },
      );
    structured<WriteResult>(
      await set({
        working: true,
        session: {
          id: "t-1",
          tool: "vetra-code",
          url: "vetra://threads/env/t1",
        },
      }),
    );
    const again = structured<WriteResult>(
      await set({
        working: true,
        note: "still here",
        session: { id: "t-1", url: "vetra://threads/env/t1" },
      }),
    ).issue;
    expect(again.agents).toEqual([
      expect.objectContaining({ tool: "vetra-code", note: "still here" }),
    ]);
    // A new session without a tool takes the client's name.
    const other = structured<WriteResult>(
      await set({ working: true, session: { id: "t-2" } }),
    ).issue;
    expect(other.agents?.[1]).toMatchObject({ tool: "claude-code" });
  });

  // AC 10-68
  it("stores a link as the URL parser writes it, and refuses a link of another tool", async () => {
    const worker = await paired(await member("ivan"));
    const issue = structured<WriteResult>(
      await worker.client.callTool("iy_issue_create", {
        title: "Links",
        project: "IY",
      }),
    ).issue;
    const set = (session: Record<string, unknown>) =>
      worker.client.callTool(
        "iy_issue_set_agent",
        { issue: issue.ref, working: true, session },
        { origin: { client: "claude-code" } },
      );
    structured<WriteResult>(
      await set({ id: "s-1", url: "HTTPS://Example.com/a b" }),
    );
    const stored = await globalState<{ agents: { url: string | null }[] }>(
      issue.id,
    );
    expect(stored.agents.map((row) => row.url)).toEqual([
      "https://example.com/a%20b",
    ]);
    for (const session of [
      { id: "s-2", url: "vetra://threads/env/t2" },
      { id: "s-2", tool: "t3-code", url: "vetra://threads/env/t2" },
      { id: "s-2", tool: "cursor", url: "cursor://open" },
      { id: "s-2", tool: "t3-code", url: "t3code://threads/a/b?x=1" },
    ])
      expect(
        errorOf(await set(session)),
        JSON.stringify(session),
      ).toMatchObject({
        code: "invalid_input",
        details: { field: "session.url" },
      });
  });
});

describe("rate limits", () => {
  // AC 10-12
  it("refuse the 61st write and the 61st search of a minute, and a 201-character query", async () => {
    const dave = await member("dave");
    const rater = await paired(dave);
    const issue = structured<WriteResult>(
      await rater.client.callTool("iy_issue_create", {
        title: "Rated",
        project: "IY",
      }),
    ).issue;
    const prepare = () =>
      rater.rpc("tools/call", {
        name: "iy_issue_set_agent",
        arguments: { issue: issue.id, working: true },
      });
    // The create above was the first write of the minute.
    for (let call = 2; call <= 60; call++) {
      const answer = await prepare();
      expect(
        (answer.body.result as { isError?: boolean }).isError,
        `write ${call}`,
      ).toBeFalsy();
    }
    const refused = checkResult(
      "iy_issue_set_agent",
      (await prepare()).body.result as ToolResult,
    );
    expect(refused.structuredContent).toMatchObject({
      code: "rate_limited",
      details: { bucket: "writes", retryAfter: expect.any(Number) as number },
    });

    const search = () => rater.client.callTool("iy_search", { query: "Rated" });
    for (let call = 1; call <= 60; call++)
      expect((await search()).isError, `search ${call}`).toBeFalsy();
    expect(errorOf(await search())).toMatchObject({
      code: "rate_limited",
      details: { bucket: "search", retryAfter: expect.any(Number) as number },
    });
    const long = await agent.client.callTool("iy_search", {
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
          await large.client.callTool("iy_search", {
            query: "issue",
            limit: 20,
          })
        ).isError,
      ).toBeFalsy();
    expect(
      errorOf(
        await large.client.callTool("iy_search", {
          query: "issue",
          limit: 20,
        }),
      ).code,
    ).toBe("rate_limited");
    const small = await paired(await member("erin"));
    for (let call = 1; call <= 300; call++)
      expect(
        (
          await small.client.callTool("iy_search", {
            query: "issue",
            limit: 5,
          })
        ).isError,
        `search ${call}`,
      ).toBeFalsy();
    const long = await small.client.callTool("iy_search", {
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
type IssueState = {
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

  /** An issue linked to a GitHub issue of the repository, tracked, signed by the bot. */
  async function tracked(syncMode: keyof typeof repositories) {
    const title = `Tracked in ${syncMode}`;
    const id = await tracker.createIssue(workspace, projectId, title);
    githubIssues += 1;
    await asBot(
      id,
      Issue.actions.linkGithubIssue({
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
            publishNewIssues: true,
          },
          at: new Date().toISOString(),
        }),
      );
    }
  }, 60_000);

  // AC 10-7
  it("keeps an agent from moving a GitHub-linked issue across the closed line", async () => {
    const issue = await tracked("TWO_WAY");
    const done = await agent.client.callTool("iy_issue_update", {
      issue,
      status: "Done",
    });
    expect(errorOf(done)).toMatchObject({
      code: "denied",
      details: { reason: "github_closed_line" },
    });
    const review = structured<WriteResult>(
      await agent.client.callTool("iy_issue_update", {
        issue,
        status: "In Review",
      }),
    );
    expect(review.issue.status.name).toBe("In Review");
    expect(review.failed).toEqual([]);
  }, 60_000);

  // AC 10-8
  // AC 08-41
  // AC 14-19
  it("refuses synced fields of a tracked two-way issue while the switch is off, and allows the rest", async () => {
    const twoWay = await tracked("TWO_WAY");
    const refused = await agent.client.callTool("iy_issue_update", {
      issue: twoWay,
      title: "Renamed by the agent",
      priority: "high",
    });
    expect(errorOf(refused)).toMatchObject({
      code: "denied",
      details: { reason: "github_posting", fields: ["title"] },
    });
    const kept = await globalState<IssueState>(twoWay);
    expect(kept.title).toBe("Tracked in TWO_WAY");
    expect(kept.priority).toBe("NONE");

    const native = await tracker.createIssue(workspace, projectId, "Native");
    for (const issue of [native, await tracked("OFF")]) {
      const result = structured<WriteResult>(
        await agent.client.callTool("iy_issue_update", {
          issue,
          title: "Renamed by the agent",
          priority: "high",
        }),
      );
      expect(result.issue.title).toBe("Renamed by the agent");
      expect(result.failed).toEqual([]);
    }

    const imported = await tracked("IMPORT");
    const label = await agent.client.callTool("iy_issue_update", {
      issue: imported,
      addLabels: ["Bug"],
    });
    expect(structured<WriteResult>(label).failed).toEqual([]);
    expect(
      errorOf(
        await agent.client.callTool("iy_issue_update", {
          issue: imported,
          title: "Renamed by the agent",
        }),
      ),
    ).toMatchObject({
      code: "denied",
      details: { reason: "import_read_only" },
    });

    expect(
      errorOf(
        await agent.client.callTool("iy_comment_add", {
          issue: twoWay,
          body: "Posted to the issue",
          internal: false,
        }),
      ),
    ).toMatchObject({ code: "denied", details: { reason: "github_posting" } });
    await agent.client.callTool("iy_comment_add", {
      issue: twoWay,
      body: "Only here",
      internal: true,
    });
    expect(
      (await globalState<IssueState>(twoWay)).comments.map((c) => c.body),
    ).toEqual(["Only here"]);
  }, 60_000);

  // AC 10-9
  // AC 08-41
  it("leaves a new issue unpublished while the switch is off, and publishes it with the switch on", async () => {
    type Created = WriteResult & {
      published: boolean;
      publishReason?: string;
    };
    const quiet = structured<Created>(
      await agent.client.callTool("iy_issue_create", {
        title: "Not on GitHub",
        project: "GH",
      }),
    );
    expect(quiet).toMatchObject({
      published: false,
      publishReason: "github_posting",
    });
    expect(
      (await globalState<IssueState>(quiet.issue.id)).publishRequest,
    ).toBeNull();

    const before = (await agent.client.callTool("iy_issue_list", {
      project: "GH",
    })) as { structuredContent?: { issues: unknown[] } };
    const explicit = await agent.client.callTool("iy_issue_create", {
      title: "Asked to publish",
      project: "GH",
      publish: true,
    });
    expect(errorOf(explicit)).toMatchObject({
      code: "denied",
      details: { reason: "github_posting" },
    });
    const after = (await agent.client.callTool("iy_issue_list", {
      project: "GH",
    })) as { structuredContent?: { issues: unknown[] } };
    expect(after.structuredContent?.issues.length).toBe(
      before.structuredContent?.issues.length,
    );

    const poster = await paired(alice, {
      label: "Claude Code that posts",
      mayPostToGitHub: true,
    });
    const published = structured<Created>(
      await poster.client.callTool("iy_issue_create", {
        title: "On GitHub",
        project: "GH",
      }),
    );
    expect(published.published).toBe(true);
    expect(published.publishReason).toBeUndefined();
    expect(
      (await globalState<IssueState>(published.issue.id)).publishRequest,
    ).toMatchObject({ repositoryId: repositories.TWO_WAY });
  }, 60_000);
});

describe("issues in full", () => {
  // AC 10-1
  it("return comment threads with their replies, and estimates with two decimals", async () => {
    const created = structured<WriteResult & { issue: { estimate: number } }>(
      await agent.client.callTool("iy_issue_create", {
        title: "Threads",
        project: "IY",
        estimate: 2.5,
      }),
    );
    expect(created.issue.estimate).toBe(2.5);
    const issue = created.issue.id;
    await agent.client.callTool("iy_comment_add", { issue, body: "First" });
    const [first] = (await globalState<{ comments: { id: string }[] }>(issue))
      .comments;
    await agent.client.callTool("iy_comment_add", {
      issue,
      body: "A reply",
      parentCommentId: first.id,
    });
    const read = structured<{
      issue: { comments: { body: string; replies: { body: string }[] }[] };
    }>(await agent.client.callTool("iy_issue_get", { issue })).issue;
    expect(read.comments).toEqual([
      expect.objectContaining({
        body: "First",
        replies: [expect.objectContaining({ body: "A reply" })],
      }),
    ]);
    const updated = structured<WriteResult & { issue: { estimate: number } }>(
      await agent.client.callTool("iy_issue_update", { issue, estimate: 0.25 }),
    );
    expect(updated.issue.estimate).toBe(0.25);
  }, 60_000);

  // AC 10-61
  it("return the id of a new comment, for a reply and an edit", async () => {
    type Added = { comment: { id: string; createdAt: string } };
    // Its own key, so its writes don't share the other tests' writes bucket.
    const { client } = await paired(alice, { label: "Claude Code commenting" });
    const created = structured<WriteResult>(
      await client.callTool("iy_issue_create", {
        title: "Comment ids",
        project: "IY",
      }),
    );
    const issue = created.issue.id;
    const added = structured<WriteResult & Added>(
      await client.callTool("iy_comment_add", { issue, body: "Top" }),
    );
    expect(added.issue.id).toBe(issue);
    expect(Date.parse(added.comment.createdAt)).not.toBeNaN();
    const reply = structured<Added>(
      await client.callTool("iy_comment_add", {
        issue,
        body: "Under it",
        parentCommentId: added.comment.id,
      }),
    );
    expect(reply.comment.id).not.toBe(added.comment.id);
    const second = structured<Added>(
      await client.callTool("iy_comment_add", {
        issue,
        body: "Under the reply",
        parentCommentId: reply.comment.id,
      }),
    );
    structured(
      await client.callTool("iy_comment_edit", {
        issue,
        commentId: added.comment.id,
        body: "Top, edited",
      }),
    );
    const read = structured<{
      issue: {
        comments: {
          id: string;
          body: string;
          createdAt: string;
          replies: { id: string; body: string }[];
        }[];
      };
    }>(await client.callTool("iy_issue_get", { issue })).issue;
    expect(read.comments).toEqual([
      expect.objectContaining({
        id: added.comment.id,
        body: "Top, edited",
        createdAt: added.comment.createdAt,
        replies: [
          expect.objectContaining({ id: reply.comment.id, body: "Under it" }),
          expect.objectContaining({
            id: second.comment.id,
            body: "Under the reply",
          }),
        ],
      }),
    ]);

    const plan = structured<{ plan: { id: string } }>(
      await client.callTool("iy_plan_create", {
        issue,
        title: "Plan",
        body: "Step one.",
      }),
    ).plan;
    const onPlan = structured<{ plan: { id: string } } & Added>(
      await client.callTool("iy_plan_comment", {
        plan: plan.id,
        body: "Why?",
      }),
    );
    expect(onPlan.plan.id).toBe(plan.id);
    const planReply = structured<Added>(
      await client.callTool("iy_plan_comment", {
        plan: plan.id,
        body: "Because.",
        parentCommentId: onPlan.comment.id,
      }),
    );
    const planRead = structured<{
      plan: {
        comments: {
          id: string;
          createdAt: string;
          replies: { id: string }[];
        }[];
      };
    }>(await client.callTool("iy_plan_get", { plan: plan.id })).plan;
    expect(planRead.comments).toEqual([
      expect.objectContaining({
        id: onPlan.comment.id,
        createdAt: onPlan.comment.createdAt,
        replies: [expect.objectContaining({ id: planReply.comment.id })],
      }),
    ]);
  }, 60_000);

  it("upload a file a write names and place it in the text by its alias", async () => {
    const bytes = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 7,
    ]);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const path = join(mkdtempSync(join(tmpdir(), "iy-upload-")), "shot.png");
    writeFileSync(path, bytes);
    const created = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "With a screenshot",
        project: "IY",
        description: "See ![shot](attachment-alias://shot)",
        attachments: [{ path, alias: "shot" }],
      }),
    );
    expect(created.failed).toEqual([]);
    type Stored = {
      description: string;
      attachments: { ref: string; name: string; mimeType: string }[];
    };
    const state = await globalState<Stored>(created.issue.id);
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
          `${tracker.switchboard.url}/attachments/${hash}?documentId=${created.issue.id}`,
          { headers: { authorization: `Bearer ${await alice.bearerToken()}` } },
        ),
      (response) => response.status === 200,
      10_000,
    );
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);

    // The same bytes again: nothing to upload, and the issue keeps one entry.
    const again = structured<WriteResult>(
      await agent.client.callTool("iy_issue_update", {
        issue: created.issue.id,
        attachments: [{ path }],
      }),
    );
    expect(again.failed).toEqual([]);
    expect(
      (await globalState<Stored>(created.issue.id)).attachments,
    ).toHaveLength(1);
  }, 60_000);
});

describe("result shapes", () => {
  type Detailed = Summary & {
    description: string;
    descriptionRevisionId: string;
    relations: unknown[];
    links: unknown[];
    attachments: unknown[];
    comments: unknown[];
    activity: { at: string }[];
  };
  type PlanView = {
    plan: {
      id: string;
      ref: string;
      title: string;
      body: string;
      revisionId: string;
      attachments?: { id: string; name: string }[];
      comments?: unknown[];
    };
    failedWrites?: unknown[];
  };

  // AC 10-41
  it("nest one issue or plan under issue or plan, with its details inside", async () => {
    const created = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "Nested",
        project: "IY",
        description: "First words",
      }),
    ).issue;
    await agent.client.callTool("iy_comment_add", {
      issue: created.id,
      body: "A note",
    });
    // Two activity rows at one time, so a page boundary falls between them.
    const moment = new Date().toISOString();
    for (const title of ["Nested once", "Nested twice"])
      await asMember(alice, created.id, {
        ...Issue.actions.setTitle({ title, at: moment }),
        timestampUtcMs: moment,
      });
    const got = await until(
      async () =>
        structured<{ issue: Detailed; activityNextBefore?: string }>(
          await agent.client.callTool("iy_issue_get", { issue: created.ref }),
        ),
      (view) =>
        view.issue.activity.filter((entry) => entry.at === moment).length === 2,
      10_000,
    );
    expect(Object.keys(got)).toEqual(["issue"]);
    expect(got.issue).toMatchObject({
      id: created.id,
      ref: created.ref,
      description: "First words",
      relations: [],
      links: [],
      attachments: [],
      comments: [expect.objectContaining({ body: "A note" })],
    });
    expect(got.issue.activity.length).toBeGreaterThan(0);

    const paged = structured<{ issue: Detailed; activityNextBefore: string }>(
      await agent.client.callTool("iy_issue_get", {
        issue: created.ref,
        activityLimit: 1,
      }),
    );
    expect(paged.issue.activity).toHaveLength(1);
    // Walking the pages back with activityNextBefore as activityBefore yields
    // the whole activity once, rows sharing a time included.
    const walked = [...paged.issue.activity];
    let cursor: string | undefined = paged.activityNextBefore;
    while (cursor) {
      const page: { issue: Detailed; activityNextBefore?: string } = structured(
        await agent.client.callTool("iy_issue_get", {
          issue: created.ref,
          activityLimit: 1,
          activityBefore: cursor,
        }),
      );
      walked.unshift(...page.issue.activity);
      cursor = page.activityNextBefore;
    }
    expect(walked).toEqual(got.issue.activity);
    expect(
      errorOf(
        await agent.client.callTool("iy_issue_get", {
          issue: created.ref,
          activityBefore: "garbage~x",
        }),
      ),
    ).toMatchObject({
      code: "invalid_input",
      details: { field: "activityBefore" },
    });

    // Two comments at one time: paging by the later one's id still returns
    // the earlier one.
    for (const id of ["tie-1", "tie-2"])
      await asMember(alice, created.id, {
        ...Issue.actions.addComment({
          id,
          body: id,
          parentId: null,
          internal: true,
          at: moment,
        }),
        timestampUtcMs: moment,
      });
    const before = await until(
      async () =>
        structured<{ issue: Detailed }>(
          await agent.client.callTool("iy_issue_get", {
            issue: created.ref,
            commentsBefore: "tie-2",
          }),
        ).issue.comments.map((comment) => (comment as { body: string }).body),
      (bodies) => bodies.includes("tie-1"),
      10_000,
    );
    expect(before).toEqual(["A note", "tie-1"]);

    const updated = structured<WriteResult>(
      await agent.client.callTool("iy_issue_update", {
        issue: created.ref,
        expectedRevision: got.issue.descriptionRevisionId,
        description: "Second words",
      }),
    );
    expect(updated.failed).toEqual([]);

    const plan = structured<{ plan: { id: string; revisionId: string } }>(
      await agent.client.callTool("iy_plan_create", {
        issue: created.ref,
        title: "Old title",
        body: "Old body.",
      }),
    ).plan;
    await agent.client.callTool("iy_plan_update", {
      plan: plan.id,
      expectedRevision: plan.revisionId,
      title: "New title",
      body: "New body.",
    });
    const current = structured<PlanView>(
      await agent.client.callTool("iy_plan_get", { plan: plan.id }),
    );
    expect(Object.keys(current).sort()).toEqual(["failedWrites", "plan"]);
    expect(current.plan).toMatchObject({
      id: plan.id,
      title: "New title",
      body: "New body.",
      attachments: [],
      comments: [],
    });
    const first = structured(
      await agent.client.callTool("iy_plan_get", {
        plan: plan.id,
        revision: 1,
      }),
    );
    expect(first).toEqual({
      revision: {
        plan: { id: plan.id, ref: current.plan.ref },
        number: 1,
        title: "Old title",
        body: "Old body.",
      },
    });
  }, 60_000);

  // AC 10-42
  it("give every error a text that is the JSON of its code, message and details", async () => {
    const fromServer = await agent.client.callTool("iy_issue_get", {
      issue: "IY-99999",
    });
    const fromBridge = await agent.client.callTool("iy_issue_update", {
      issue: "IY-1",
      attachments: [{ path: "/etc/hosts" }],
    });
    for (const [result, code] of [
      [fromServer, "not_found"],
      [fromBridge, "invalid_input"],
    ] as const) {
      expect(result.isError).toBe(true);
      expect(JSON.parse(result.content[0].text)).toEqual(
        result.structuredContent,
      );
      const error = errorOf(result);
      expect(error.code).toBe(code);
      expect(error.message).not.toBe("");
      expect(error.details).toBeTypeOf("object");
    }
  });

  // AC 10-43
  // AC 07-20
  // AC 10-62
  it("take a status by name, number a new issue, carry a plan's attachment in one call and list the labels an unknown one misses", async () => {
    const created = structured<
      WriteResult & { issue: { numberPending: boolean } }
    >(
      await agent.client.callTool("iy_issue_create", {
        title: "Started",
        project: "IY",
        status: "in progress",
      }),
    ).issue;
    expect(created.status.name).toBe("In Progress");
    expect(created.numberPending).toBe(false);
    expect(created.ref).toMatch(/^IY-\d+$/);

    const bytes = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 41,
    ]);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const path = join(mkdtempSync(join(tmpdir(), "iy-plan-")), "diagram.png");
    writeFileSync(path, bytes);
    const plan = structured<{ plan: { id: string }; failed: unknown[] }>(
      await agent.client.callTool("iy_plan_create", {
        issue: created.ref,
        title: "With a diagram",
        body: "See ![diagram](attachment-alias://diagram)",
        attachments: [{ path, alias: "diagram" }],
      }),
    );
    expect(plan.failed).toEqual([]);
    const stored = await globalState<{ attachments: { ref: string }[] }>(
      created.id,
    );
    expect(stored.attachments.map((entry) => entry.ref)).toEqual([
      `attachment://v1:${hash}`,
    ]);
    const read = structured<PlanView>(
      await agent.client.callTool("iy_plan_get", { plan: plan.plan.id }),
    ).plan;
    expect(read.body).toBe(`See ![diagram](attachment://v1:${hash})`);
    expect(read.attachments?.map((entry) => entry.name)).toEqual([
      "diagram.png",
    ]);

    // An HTML page is declared text/html, so Connect renders its embed (07-20).
    const page = new TextEncoder().encode("<!doctype html><h1>Report</h1>");
    const pageHash = createHash("sha256").update(page).digest("hex");
    const pagePath = join(
      mkdtempSync(join(tmpdir(), "iy-plan-")),
      "report.html",
    );
    writeFileSync(pagePath, page);
    const report = structured<{ plan: { id: string }; failed: unknown[] }>(
      await agent.client.callTool("iy_plan_create", {
        issue: created.ref,
        title: "With a report",
        body: "![report](attachment-alias://report)",
        attachments: [{ path: pagePath, alias: "report" }],
      }),
    );
    expect(report.failed).toEqual([]);
    const withPage = await globalState<{
      attachments: { ref: string; name: string; mimeType: string }[];
    }>(created.id);
    expect(withPage.attachments).toContainEqual(
      expect.objectContaining({
        ref: `attachment://v1:${pageHash}`,
        name: "report.html",
        mimeType: "text/html",
      }),
    );
    expect(
      structured<PlanView>(
        await agent.client.callTool("iy_plan_get", { plan: report.plan.id }),
      ).plan.body,
    ).toBe(`![report](attachment://v1:${pageHash})`);

    await agent.client.callTool("iy_label_create", {
      project: "IY",
      name: "triage",
    });
    const names = structured<{ labels: { name: string }[] }>(
      await agent.client.callTool("iy_project_get", { project: "IY" }),
    ).labels.map((label) => label.name);
    expect(names).toContain("triage");
    const unknown = errorOf(
      await agent.client.callTool("iy_issue_create", {
        title: "Labelled",
        project: "IY",
        labels: ["nope"],
      }),
    );
    expect(unknown).toMatchObject({
      code: "invalid_input",
      details: { field: "labels", labels: names },
    });
    expect(unknown.message).toContain(`Its labels are: ${names.join(", ")}.`);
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
      "issueyard/initiative",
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
        agent.client.callTool("iy_issue_list", {
          project: "PL",
          initiative: initiativeId,
        }),
      (result) => !result.isError,
      15_000,
    );
  }, 60_000);

  // AC 10-23
  it("set an issue's cycle and initiative, list the current cycle's issues and describe the cycles of the project", async () => {
    const inCycle = structured<WriteResult & { issue: Planned }>(
      await agent.client.callTool("iy_issue_create", {
        title: "Planned",
        project: "PL",
        cycle: "sprint 1",
      }),
    );
    expect(inCycle.failed).toEqual([]);
    expect(inCycle.issue.cycle).toEqual({
      id: cycleIds.current,
      name: "Sprint 1",
    });
    const outside = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "Unplanned",
        project: "PL",
      }),
    );

    const current = structured<{ issues: Planned[] }>(
      await agent.client.callTool("iy_issue_list", {
        project: "PL",
        cycle: "current",
      }),
    );
    expect(current.issues.map((issue) => issue.id)).toEqual([inCycle.issue.id]);
    const everywhere = structured<{ issues: Planned[] }>(
      await agent.client.callTool("iy_issue_list", {
        project: "*",
        cycle: "current",
      }),
    );
    expect(everywhere.issues.map((issue) => issue.id)).toEqual([
      inCycle.issue.id,
    ]);

    const moved = structured<WriteResult & { issue: Planned }>(
      await agent.client.callTool("iy_issue_update", {
        issue: outside.issue.id,
        cycle: cycleIds.next,
        initiative: initiativeId,
      }),
    );
    expect(moved.failed).toEqual([]);
    expect(moved.issue.cycle).toEqual({ id: cycleIds.next, name: "Sprint 2" });
    expect(moved.issue.initiative).toEqual({
      id: initiativeId,
      title: "Launch",
    });
    const byInitiative = structured<{ issues: Planned[] }>(
      await agent.client.callTool("iy_issue_list", {
        project: "PL",
        initiative: initiativeId,
      }),
    );
    expect(byInitiative.issues.map((issue) => issue.id)).toEqual([
      outside.issue.id,
    ]);
    const cleared = structured<WriteResult & { issue: Planned }>(
      await agent.client.callTool("iy_issue_update", {
        issue: outside.issue.id,
        cycle: null,
        initiative: null,
      }),
    );
    expect(cleared.issue.cycle).toBeUndefined();
    expect(cleared.issue.initiative).toBeUndefined();

    const project = structured<{
      cycles: { id: string; name: string; state: string }[];
    }>(await agent.client.callTool("iy_project_get", { project: "PL" }));
    expect(project.cycles.map((cycle) => [cycle.name, cycle.state])).toEqual([
      ["Sprint 1", "active"],
      ["Sprint 2", "upcoming"],
      ["Twin", "upcoming"],
      ["TWIN", "upcoming"],
    ]);
  }, 60_000);

  // AC 10-40
  it("link the project's repository settings, which no tool changes", async () => {
    const { settingsUrl } = structured<{ settingsUrl: string }>(
      await agent.client.callTool("iy_project_get", { project: "PL" }),
    );
    const issue = structured<{ issue: { url: string } }>(
      await agent.client.callTool("iy_issue_create", {
        title: "Next to the settings",
        project: "PL",
      }),
    ).issue;
    const app = issue.url.slice(0, issue.url.indexOf("/issue/"));
    expect(app.endsWith(`/${workspace.slug}`)).toBe(true);
    expect(settingsUrl).toBe(`${app}/PL/settings/repositories`);
    const settings = new URL(settingsUrl);
    expect(
      settings.pathname.endsWith(`/${workspace.slug}/PL/settings/repositories`),
    ).toBe(true);
    expect(routeOf(`/${workspace.slug}/PL/settings/repositories`)).toBe(
      "/_app/$workspace/$projectKey/settings/repositories",
    );
    expect(
      catalog.tools.filter((tool) => /repositor/i.test(tool.name)),
    ).toEqual([]);
  });

  // AC 10-23
  it("refuse a cycle name that two cycles share or nobody has, and an unknown initiative", async () => {
    const issue = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "Refusals",
        project: "PL",
      }),
    ).issue.id;
    const ambiguous = errorOf(
      await agent.client.callTool("iy_issue_update", {
        issue,
        cycle: "twin",
      }),
    );
    expect(ambiguous.code).toBe("ambiguous_reference");
    expect(ambiguous.details.candidates).toHaveLength(2);
    expect(
      errorOf(
        await agent.client.callTool("iy_issue_update", {
          issue,
          cycle: "Sprint 99",
        }),
      ),
    ).toMatchObject({ code: "not_found", details: { kind: "cycle" } });
    expect(
      errorOf(
        await agent.client.callTool("iy_issue_update", {
          issue,
          initiative: generateId(),
        }),
      ),
    ).toMatchObject({ code: "not_found", details: { kind: "initiative" } });
  }, 60_000);

  // AC 09-13
  it("refuse an initiative that doesn't link the issue's project, because agents can't manage initiatives", async () => {
    const unlinked = await createInitiative("Elsewhere", []);
    await until(
      () =>
        agent.client.callTool("iy_issue_list", {
          project: "PL",
          initiative: unlinked,
        }),
      (result) => !result.isError,
      15_000,
    );
    const created = errorOf(
      await agent.client.callTool("iy_issue_create", {
        title: "Unlinked",
        project: "PL",
        initiative: unlinked,
      }),
    );
    expect(created).toMatchObject({
      code: "denied",
      details: { reason: "initiative_not_linked", kind: "initiative" },
    });
    const issue = structured<WriteResult>(
      await agent.client.callTool("iy_issue_create", {
        title: "Stays out",
        project: "PL",
      }),
    ).issue.id;
    expect(
      errorOf(
        await agent.client.callTool("iy_issue_update", {
          issue,
          initiative: unlinked,
        }),
      ),
    ).toMatchObject({ code: "denied" });
    const read = structured<{ issue: Planned }>(
      await agent.client.callTool("iy_issue_get", { issue }),
    ).issue;
    expect(read.id).toBe(issue);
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
      ["iy_issue_list", { project: "PL", cycle: "current" }],
      ["iy_issue_list", { project: "PL", initiative: "x" }],
      ["iy_issue_create", { title: "t", cycle: "Sprint 1" }],
      ["iy_issue_update", { issue: "t", cycle: null }],
      ["iy_issue_update", { issue: "t", initiative: "x" }],
    ];
    for (const [name, args] of calls) {
      expect(m5.get(name)!(args)).toBe(true);
      const validate = m4.get(name)!;
      expect(validate(args)).toBe(false);
      expect(validate.errors?.[0]?.keyword).toBe("additionalProperties");
    }
  });
});

/**
 * What happens to one request: sent, lost on the way out or back, sent with
 * its answer's body cut off after the headers, or answered by the test.
 */
type Fate =
  | "send"
  | "lose request"
  | "lose answer"
  | "cut answer"
  | (() => Response);

/**
 * Spies on `fetch` for the MCP route: `fate` decides each request's fate
 * from its tool and how many requests of that tool came before.
 */
function network(
  fate: (
    tool: string,
    nth: number,
    params: Record<string, unknown>,
  ) => Fate | Promise<Fate>,
) {
  const real = globalThis.fetch;
  const calls: string[] = [];
  const sentAt: number[] = [];
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const body =
        typeof input === "string" &&
        input.endsWith("/mcp") &&
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as {
              method: string;
              params: { name?: string; arguments?: Record<string, unknown> };
            })
          : undefined;
      if (!body) return real(input, init);
      const tool = body.params.name ?? body.method;
      const nth = calls.filter((call) => call === tool).length;
      calls.push(tool);
      if (tool === "iy_commit") sentAt.push(Date.now());
      const what = await fate(tool, nth, body.params.arguments ?? {});
      if (what === "lose request") throw new TypeError("fetch failed");
      if (typeof what === "function") return what();
      const response = await real(input, init);
      if (what === "lose answer") {
        await response.text();
        throw new TypeError("fetch failed");
      }
      if (what === "cut answer") {
        await response.text();
        const cut = new ReadableStream({
          pull: (controller) => controller.error(new TypeError("terminated")),
        });
        return new Response(cut, {
          status: response.status,
          headers: response.headers,
        });
      }
      return response;
    });
  return {
    count: (tool: string) => calls.filter((call) => call === tool).length,
    /** When each `iy_commit` was sent. */
    commitsSentAt: sentAt,
    restore: () => spy.mockRestore(),
  };
}

/** An `iy_commit` tool error, as the route would answer it. */
const commitError = (error: {
  code: string;
  message: string;
  details: Record<string, unknown>;
}) =>
  Response.json({
    jsonrpc: "2.0",
    id: 1,
    result: {
      content: [{ type: "text", text: JSON.stringify(error) }],
      structuredContent: error,
      isError: true,
    },
  });

const running = () =>
  commitError({
    code: "unavailable",
    message: "An earlier commit of this batch is still running.",
    details: { retryAfter: 1, reason: "commit_running" },
  });

describe("a commit with no answer", () => {
  let retrying: AgentClient;
  let hurried: AgentClient;
  let floored: AgentClient;
  // Its own key, so its writes don't share the other tests' writes bucket.
  let own: PairedAgent;
  /** The audit rows of `iy_issue_create` calls that wrote the issue. */
  const auditRows = async (issueId: string) => {
    const { api } = tracker.switchboard.handle as unknown as {
      api: { relationalDb: IRelationalDb };
    };
    const db =
      await api.relationalDb.createNamespace<GatewayDB>("AgentGateway");
    const rows = await db
      .selectFrom("agent_calls")
      .select("operation_ids")
      .where("tool", "=", "iy_issue_create")
      .execute();
    return rows.filter((row) =>
      JSON.stringify(row.operation_ids).includes(issueId),
    ).length;
  };
  const titled = async (title: string) => {
    const listed = structured<{ issues: { title: string }[] }>(
      await own.client.callTool("iy_issue_list", {
        project: "RT",
        limit: 100,
      }),
    );
    return listed.issues.filter((issue) => issue.title === title);
  };
  const create = async (client: AgentClient, title: string) =>
    client.callTool("iy_issue_create", { title, project: "RT" });

  beforeAll(async () => {
    await tracker.createProject(alice, workspace, "RT");
    own = await paired(alice, { label: "Claude Code on a flaky network" });
    const open = async (commit: ClientSettings["commit"]) =>
      checkedClient(
        await AgentClient.open(
          { configDir: own.configDir },
          own.connection,
          own.client.workspace,
          { commit },
        ),
      );
    retrying = await open({
      retryDelaysMs: [0, 0, 0],
      pollMs: 0,
      minPollMs: 0,
    });
    hurried = await open({
      retryDelaysMs: [0, 0, 0],
      pollMs: 10,
      minPollMs: 0,
      deadlineMs: 300,
    });
    floored = await open({ retryDelaysMs: [0, 0, 0] });
  }, 60_000);

  // AC 10-34
  it("is sent again with the same prepareId and writes once", async () => {
    const prepareIds: unknown[] = [];
    const spied = network((tool, nth, args) => {
      if (tool !== "iy_commit") return "send";
      prepareIds.push(args.prepareId);
      if (nth === 0) return "lose answer";
      return nth === 1 ? "lose request" : "send";
    });
    let result;
    try {
      result = await create(retrying, "Committed once");
    } finally {
      spied.restore();
    }
    expect(outputErrors("iy_issue_create", result.structuredContent)).toEqual(
      [],
    );
    expect(structured<WriteResult>(result).issue.title).toBe("Committed once");
    expect(spied.count("iy_issue_create")).toBe(1);
    expect(spied.count("iy_commit")).toBe(3);
    expect(new Set(prepareIds).size).toBe(1);
    const found = await until(
      () => titled("Committed once"),
      (issues) => issues.length > 0,
      10_000,
    );
    expect(found).toHaveLength(1);
    expect(await auditRows(structured<WriteResult>(result).issue.id)).toBe(1);
  });

  // AC 10-34
  it("is sent again when its answer breaks off mid-body", async () => {
    const spied = network((tool, nth) =>
      tool === "iy_commit" && nth === 0 ? "cut answer" : "send",
    );
    let result;
    try {
      result = await create(retrying, "Cut off once");
    } finally {
      spied.restore();
    }
    expect(structured<WriteResult>(result).issue.title).toBe("Cut off once");
    expect(spied.count("iy_issue_create")).toBe(1);
    expect(spied.count("iy_commit")).toBe(2);
    const found = await until(
      () => titled("Cut off once"),
      (issues) => issues.length > 0,
      10_000,
    );
    expect(found).toHaveLength(1);
  });

  // AC 10-34
  it("says the write may have applied when a repeat gets an answer that isn't a tool result", async () => {
    const timedOut = () =>
      new Response("<html>Request Timeout</html>", { status: 408 });
    const spied = network((tool, nth) => {
      if (tool !== "iy_commit") return "send";
      return nth === 0 ? "lose answer" : timedOut;
    });
    let result;
    try {
      result = await create(retrying, "Timed out by a proxy");
    } finally {
      spied.restore();
    }
    const error = errorOf(result);
    expect(typeof error.details.prepareId).toBe("string");
    expect(error).toEqual({
      code: "unavailable",
      message: "The write may have applied. Look before calling again.",
      details: { prepareId: error.details.prepareId },
    });
    expect(spied.count("iy_commit")).toBe(2);
  });

  // AC 10-34
  it("waits at least 250 ms between polls when the server says retryAfter 0", async () => {
    const soon = () =>
      commitError({
        code: "unavailable",
        message: "An earlier commit of this batch is still running.",
        details: { retryAfter: 0, reason: "commit_running" },
      });
    const spied = network((tool, nth) => {
      if (tool !== "iy_commit") return "send";
      return nth === 0 ? "lose answer" : nth <= 2 ? soon : "send";
    });
    let result;
    try {
      result = await create(floored, "Polled at the floor");
    } finally {
      spied.restore();
    }
    expect(structured<WriteResult>(result).issue.title).toBe(
      "Polled at the floor",
    );
    const sent = spied.commitsSentAt;
    expect(sent).toHaveLength(4);
    expect(sent[2] - sent[1]).toBeGreaterThanOrEqual(245);
    expect(sent[3] - sent[2]).toBeGreaterThanOrEqual(245);
  });

  // AC 10-34
  it("polls a commit that still runs until it answers, past the retries for no answer", async () => {
    const spied = network((tool, nth) => {
      if (tool !== "iy_commit") return "send";
      if (nth === 0) return "lose answer";
      return nth <= 5 ? running : "send";
    });
    let result;
    try {
      result = await create(retrying, "Committed slowly");
    } finally {
      spied.restore();
    }
    expect(structured<WriteResult>(result).issue.title).toBe(
      "Committed slowly",
    );
    expect(spied.count("iy_issue_create")).toBe(1);
    expect(spied.count("iy_commit")).toBe(7);
    const found = await until(
      () => titled("Committed slowly"),
      (issues) => issues.length > 0,
      10_000,
    );
    expect(found).toHaveLength(1);
  });

  // AC 10-34
  it("says the write may have applied when no attempt gets the outcome, and prepares nothing again", async () => {
    const proxy = () => new Response("Bad Gateway", { status: 502 });
    const crashed = () =>
      commitError({
        code: "unavailable",
        message: "The server couldn't finish this call. Try again shortly.",
        details: { retryAfter: 5, reason: "server_error" },
      });
    const cases: [string, AgentClient, Fate, (count: number) => boolean][] = [
      ["Lost at the network", retrying, "lose request", (n) => n === 4],
      ["Answered by a proxy", retrying, proxy, (n) => n === 4],
      ["Failed on the server", retrying, crashed, (n) => n === 4],
      ["Still committing elsewhere", hurried, running, (n) => n > 4],
    ];
    for (const [title, client, commitFate, sent] of cases) {
      const spied = network((tool) =>
        tool === "iy_commit" ? commitFate : "send",
      );
      let result;
      try {
        result = await create(client, title);
      } finally {
        spied.restore();
      }
      const error = errorOf(result);
      expect(typeof error.details.prepareId, title).toBe("string");
      expect(error, title).toEqual({
        code: "unavailable",
        message: "The write may have applied. Look before calling again.",
        details: { prepareId: error.details.prepareId },
      });
      expect(spied.count("iy_issue_create"), title).toBe(1);
      expect(sent(spied.count("iy_commit")), title).toBe(true);
    }
  });

  // AC 10-34
  it("returns an unavailable that is the commit's outcome without sending it again", async () => {
    const outcomes: [string, ReturnType<typeof errorOf>][] = [
      [
        "Refused by a server that doesn't own the workspace",
        {
          code: "unavailable",
          message: "Only the workspace's own server can do this.",
          details: { retryAfter: 60 },
        },
      ],
      [
        "Committed with every item failed",
        {
          code: "unavailable",
          message: "The document couldn't be created.",
          details: {
            failed: [
              {
                operation: "CREATE_ISSUE",
                documentId: "issue-1",
                code: "unavailable",
                message: "The document couldn't be created.",
              },
            ],
          },
        },
      ],
    ];
    for (const [title, outcome] of outcomes) {
      const spied = network((tool) =>
        tool === "iy_commit" ? () => commitError(outcome) : "send",
      );
      let result;
      try {
        result = await create(retrying, title);
      } finally {
        spied.restore();
      }
      expect(errorOf(result), title).toEqual(outcome);
      expect(spied.count("iy_commit"), title).toBe(1);
    }
  });

  // AC 10-34
  it("leaves a prepare and a read that fail at the network unrepeated", async () => {
    const spied = network((tool) =>
      tool === "iy_commit" ? "send" : "lose request",
    );
    let created;
    let listed;
    try {
      created = await create(retrying, "Never prepared");
      listed = await retrying.callTool("iy_issue_list", { project: "RT" });
    } finally {
      spied.restore();
    }
    expect(errorOf(created).code).toBe("unavailable");
    expect(errorOf(listed).code).toBe("unavailable");
    expect(spied.count("iy_issue_create")).toBe(1);
    expect(spied.count("iy_commit")).toBe(0);
    expect(spied.count("iy_issue_list")).toBe(1);
  });
});

describe("labels", () => {
  type Label = { id: string; name: string; color: string; group?: string };
  type Created = {
    label: Label;
    existing?: boolean;
    applied: unknown[];
    failed: unknown[];
  };
  type ProjectView = {
    labels: { name: string; color: string; group?: string }[];
    canCreateLabels: boolean;
  };
  let projectId: string;
  let admin: PairedAgent;
  let plain: PairedAgent;

  const projectOperations = async () =>
    (
      await tracker.switchboard.client.read.getOperations(projectId, {
        branch: "main",
        scopes: ["global"],
      })
    ).results.length;

  beforeAll(async () => {
    projectId = await tracker.createProject(alice, workspace, "LB");
    await asMember(
      alice,
      projectId,
      Project.actions.createLabelGroup({
        id: generateId(),
        name: "Area",
        color: "#123456",
        at: new Date().toISOString(),
      }),
    );
    const carol = await tracker.identity("carol");
    await tracker.addMember(workspace, carol, "admins");
    admin = await paired(carol, { projectIds: [projectId] });
    plain = await paired(await member("dave"));
  }, 120_000);

  // AC 10-36
  it("let an admin's agent create a label once, and return it with existing: true after", async () => {
    const created = structured<Created>(
      await admin.client.callTool("iy_label_create", {
        project: "LB",
        name: "portal",
        group: "area",
      }),
    );
    expect(created.existing).toBeUndefined();
    expect(created.failed).toEqual([]);
    expect(created.applied).toHaveLength(1);
    expect(created.label).toMatchObject({ name: "portal", group: "Area" });
    expect(created.label.color).toBe(defaultLabelColor("portal"));
    expect(defaultLabelColor("Portal ")).toBe(created.label.color);
    const seen = structured<ProjectView>(
      await admin.client.callTool("iy_project_get", { project: "LB" }),
    );
    expect(seen.labels).toContainEqual({
      name: "portal",
      color: created.label.color,
      group: "Area",
    });

    const before = await projectOperations();
    const again = structured<Created>(
      await admin.client.callTool("iy_label_create", {
        project: "LB",
        name: "Portal",
        color: "#000000",
      }),
    );
    expect(again).toEqual({
      label: created.label,
      existing: true,
      applied: [],
      failed: [],
    });
    expect(await projectOperations()).toBe(before);

    const group = await admin.client.callTool("iy_label_create", {
      project: "LB",
      name: "docs",
      group: "Nowhere",
    });
    expect(errorOf(group)).toMatchObject({
      code: "invalid_input",
      details: { field: "group", groups: ["Area"] },
    });
  }, 60_000);

  // AC 10-37
  it("deny a member's agent, and answer not_found for a project outside the grant", async () => {
    const before = await projectOperations();
    const refused = await plain.client.callTool("iy_label_create", {
      project: "LB",
      name: "backend",
    });
    expect(errorOf(refused)).toEqual({
      code: "denied",
      message:
        "Ask a workspace admin to create the label, or create it in the project's settings.",
      details: { reason: "role" },
    });
    expect(await projectOperations()).toBe(before);

    const outside = await admin.client.callTool("iy_label_create", {
      project: "IY",
      name: "backend",
    });
    expect(errorOf(outside)).toMatchObject({
      code: "not_found",
      details: { kind: "project" },
    });
  });

  // AC 10-38
  it("tell who may create labels, and point an admin's agent to the tool for an unknown label", async () => {
    const view = async (who: PairedAgent) =>
      structured<ProjectView>(
        await who.client.callTool("iy_project_get", { project: "LB" }),
      ).canCreateLabels;
    expect(await view(agent)).toBe(true);
    expect(await view(admin)).toBe(true);
    expect(await view(plain)).toBe(false);

    const hint = "Create it with iy_label_create first.";
    const unknown = async (who: PairedAgent) =>
      errorOf(
        await who.client.callTool("iy_issue_create", {
          project: "LB",
          title: "Labelled",
          labels: ["frontend"],
        }),
      );
    expect(await unknown(admin)).toMatchObject({
      code: "invalid_input",
      details: { field: "labels" },
    });
    expect((await unknown(admin)).message).toContain(hint);
    expect((await unknown(plain)).message).not.toContain(hint);
  });
});

describe("external refs", () => {
  type Created = WriteResult & {
    existing: boolean;
    issue: Summary & { externalRef?: string; archived: boolean };
  };
  // Its own write bucket: the tests above spend the shared agent's.
  let importer: PairedAgent;
  let scoped: PairedAgent;
  const gatewayDb = async () => {
    const { api } = tracker.switchboard.handle as unknown as {
      api: { relationalDb: IRelationalDb };
    };
    return api.relationalDb.createNamespace<GatewayDB>("AgentGateway");
  };
  const operationCount = async (id: string) =>
    (
      await tracker.switchboard.client.read.getOperations(id, {
        branch: "main",
        scopes: ["global"],
      })
    ).results.length;
  const createWith = (
    caller: PairedAgent,
    externalRef: string,
    title = externalRef,
    project = "EX",
  ) =>
    caller.client.callTool("iy_issue_create", { title, project, externalRef });

  beforeAll(async () => {
    await tracker.createProject(alice, workspace, "EX");
    const other = await tracker.createProject(alice, workspace, "EY");
    importer = await paired(alice, { label: "Importer" });
    scoped = await paired(alice, { projectIds: [other] });
  }, 60_000);

  // AC 10-44
  it("give one issue to two creates, and the second writes nothing", async () => {
    const first = structured<Created>(
      await importer.client.callTool("iy_issue_create", {
        title: "Imported once",
        project: "EX",
        externalRef: "vetra-code:T-301",
      }),
    );
    expect(first.existing).toBe(false);
    expect(first.issue.externalRef).toBe("vetra-code:T-301");
    const before = await operationCount(first.issue.id);

    const again = await importer.client.callTool("iy_issue_create", {
      title: "Imported twice",
      project: "EX",
      externalRef: "vetra-code:T-301",
    });
    expect(structured<Created>(again)).toMatchObject({
      existing: true,
      applied: [],
      failed: [],
      issue: { id: first.issue.id, title: "Imported once" },
    });
    expect(await operationCount(first.issue.id)).toBe(before);

    const got = structured<{ issue: { externalRef?: string } }>(
      await importer.client.callTool("iy_issue_get", {
        issue: first.issue.ref,
      }),
    ).issue;
    expect(got.externalRef).toBe("vetra-code:T-301");
    const listed = await until(
      async () =>
        structured<{ issues: (Summary & { externalRef?: string })[] }>(
          await importer.client.callTool("iy_issue_list", {
            project: "*",
            externalRef: "vetra-code:T-301",
          }),
        ).issues,
      (issues) => issues.length > 0,
      10_000,
    );
    expect(listed.map((issue) => [issue.id, issue.externalRef])).toEqual([
      [first.issue.id, "vetra-code:T-301"],
    ]);
    const titled = structured<{ issues: Summary[] }>(
      await importer.client.callTool("iy_issue_list", {
        project: "EX",
        limit: 200,
      }),
    ).issues.filter((issue) => issue.title.startsWith("Imported"));
    expect(titled).toHaveLength(1);
    expect(
      structured<{ issues: unknown[] }>(
        await importer.client.callTool("iy_issue_list", {
          project: "*",
          externalRef: "vetra-code:T-999",
        }),
      ).issues,
    ).toEqual([]);

    await asMember(
      alice,
      first.issue.id,
      Issue.actions.archive({ at: new Date().toISOString() }),
    );
    expect(
      structured<Created>(await createWith(importer, "vetra-code:T-301")),
    ).toMatchObject({
      existing: true,
      issue: { id: first.issue.id, archived: true },
    });
  });

  // AC 10-44
  it("free a deleted issue's ref for the next create", async () => {
    const gone = structured<Created>(
      await createWith(importer, "vetra-code:T-305", "Deleted later"),
    ).issue;
    const deleted = await tracker.switchboard.client.write.deleteDocument(
      gone.id,
    );
    await deleted.readable;
    // documentDecisions is on, so the view still returns the deleted issue.
    const stored = await tracker.switchboard.client.read.get(gone.id);
    expect(
      (stored.state as unknown as { document: { isDeleted: boolean } }).document
        .isDeleted,
    ).toBe(true);

    for (const issue of [gone.id, "ext:vetra-code:T-305"])
      expect(
        errorOf(await importer.client.callTool("iy_issue_get", { issue })),
        issue,
      ).toMatchObject({ code: "not_found" });

    // Until the index drops the issue, a create gets `unavailable`. Wait with a
    // read, which costs no write slot, then create once.
    await until(
      async () =>
        structured<{ issues: Summary[] }>(
          await importer.client.callTool("iy_issue_list", {
            project: "*",
            externalRef: "vetra-code:T-305",
          }),
        ).issues,
      (issues) => issues.length === 0,
      10_000,
    );
    const made = structured<Created>(
      await createWith(importer, "vetra-code:T-305", "Made again"),
    );
    expect(made).toMatchObject({
      existing: false,
      issue: { title: "Made again", externalRef: "vetra-code:T-305" },
    });
    expect(made.issue.id).not.toBe(gone.id);
    expect(
      structured<{ issue: Summary }>(
        await importer.client.callTool("iy_issue_get", {
          issue: "ext:vetra-code:T-305",
        }),
      ).issue.id,
    ).toBe(made.issue.id);
  });

  // AC 10-45
  it("give one issue to two creates at once, and the second waits", async () => {
    let sendFirst = () => {};
    const held = new Promise<void>((resolve) => (sendFirst = resolve));
    const spied = network(async (tool, nth): Promise<Fate> => {
      if (tool === "iy_commit" && nth === 0) await held;
      return "send";
    });
    let first;
    let second;
    try {
      first = createWith(importer, "vetra-code:T-302", "Raced");
      await expect.poll(() => spied.count("iy_commit")).toBe(1);
      second = await createWith(importer, "vetra-code:T-302", "Raced again");
      sendFirst();
      first = await first;
    } finally {
      sendFirst();
      spied.restore();
    }
    expect(errorOf(second)).toMatchObject({
      code: "unavailable",
      details: { retryAfter: 1, reason: "external_ref_pending" },
    });
    expect(spied.count("iy_issue_create")).toBe(2);
    expect(spied.count("iy_commit")).toBe(1);
    const made = structured<Created>(first);
    expect(made.existing).toBe(false);
    expect(
      structured<Created>(await createWith(importer, "vetra-code:T-302")),
    ).toMatchObject({ existing: true, issue: { id: made.issue.id } });
  });

  // AC 10-46
  it("free a ref whose prepare expired for the next create", async () => {
    const prepared = await importer.rpc("tools/call", {
      name: "iy_issue_create",
      arguments: {
        title: "Never signed",
        project: "EX",
        externalRef: "vetra-code:T-303",
      },
    });
    const sign = (
      prepared.body.result as {
        _meta: { "issueyard/sign": { prepareId: string } };
      }
    )._meta["issueyard/sign"];
    expect(
      errorOf(await createWith(importer, "vetra-code:T-303")),
    ).toMatchObject({
      code: "unavailable",
      details: { reason: "external_ref_pending" },
    });

    const db = await gatewayDb();
    await db
      .updateTable("prepared_writes")
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where("prepare_id", "=", sign.prepareId)
      .execute();
    const made = structured<Created>(
      await importer.client.callTool("iy_issue_create", {
        title: "Signed after all",
        project: "EX",
        externalRef: "vetra-code:T-303",
      }),
    );
    expect(made).toMatchObject({
      existing: false,
      issue: { title: "Signed after all", externalRef: "vetra-code:T-303" },
    });
  });

  // AC 10-47
  it("resolve as ext: in get, update and relate, and after a move", async () => {
    const made = structured<Created>(
      await importer.client.callTool("iy_issue_create", {
        title: "Known by its source id",
        project: "EX",
        externalRef: "vetra-code:T-280",
      }),
    ).issue;
    const other = structured<Created>(
      await createWith(importer, "vetra-code:T-279", "Its neighbour"),
    ).issue;

    expect(
      structured<{ issue: Summary }>(
        await importer.client.callTool("iy_issue_get", {
          issue: "ext:vetra-code:T-280",
        }),
      ).issue.id,
    ).toBe(made.id);
    expect(
      structured<WriteResult>(
        await importer.client.callTool("iy_issue_update", {
          issue: "ext:vetra-code:T-280",
          title: "Renamed by its source id",
        }),
      ).issue.title,
    ).toBe("Renamed by its source id");
    const related = await importer.client.callTool("iy_issue_relate", {
      issue: "ext:vetra-code:T-280",
      kind: "relates",
      target: "ext:vetra-code:T-279",
    });
    expect(related.isError).toBeFalsy();
    const relations = structured<{ issue: { relations: unknown[] } }>(
      await importer.client.callTool("iy_issue_get", { issue: other.id }),
    ).issue.relations;
    expect(JSON.stringify(relations)).toContain(made.id);

    await importer.client.callTool("iy_issue_move", {
      issue: "ext:vetra-code:T-280",
      project: "EY",
    });
    const moved = structured<{
      issue: Summary & { project: { key: string } };
    }>(
      await importer.client.callTool("iy_issue_get", {
        issue: "ext:vetra-code:T-280",
      }),
    ).issue;
    expect(moved).toMatchObject({ id: made.id, project: { key: "EY" } });
  });

  // AC 10-48
  it("refuse a ref in another form, and say nothing of an issue the caller can't see", async () => {
    for (const externalRef of [
      "Vetra:T-1",
      "vetra-code:",
      "-vetra:T-1",
      "vetra-code:T 1",
      `vetra-code:${"x".repeat(190)}`,
    ]) {
      expect(
        errorOf(await createWith(importer, externalRef)),
        externalRef,
      ).toMatchObject({
        code: "invalid_input",
        details: { field: "externalRef" },
      });
    }
    expect(
      errorOf(
        await importer.client.callTool("iy_issue_list", { externalRef: "Bad" }),
      ).code,
    ).toBe("invalid_input");

    await importer.client.callTool("iy_issue_create", {
      title: "Hidden from the scoped agent",
      project: "EX",
      externalRef: "vetra-code:T-304",
    });
    expect(
      errorOf(await createWith(scoped, "vetra-code:T-304", "Mine", "EY")),
    ).toEqual({
      code: "invalid_input",
      message: "externalRef is in use.",
      details: { field: "externalRef" },
    });
    expect(
      errorOf(
        await scoped.client.callTool("iy_issue_get", {
          issue: "ext:vetra-code:T-304",
        }),
      ),
    ).toMatchObject({
      code: "not_found",
      details: { kind: "externalRef", ref: "vetra-code:T-304" },
    });
    expect(
      structured<{ issues: unknown[] }>(
        await scoped.client.callTool("iy_issue_list", {
          project: "*",
          externalRef: "vetra-code:T-304",
        }),
      ).issues,
    ).toEqual([]);
  });

  type Origin = { createdAt?: string; author?: string; url?: string };
  type Got = Summary & {
    externalRef?: string;
    origin?: Origin;
    createdAt: string;
    createdBy: string;
  };

  // AC 10-49
  it("store an origin with the ref, and keep the issue's own createdAt and createdBy", async () => {
    const before = Date.now();
    const made = structured<Created>(
      await importer.client.callTool("iy_issue_create", {
        title: "Imported with its origin",
        project: "EX",
        externalRef: "vetra-code:T-306",
        origin: {
          createdAt: "2024-03-01T10:30:00+01:00",
          author: " Dana from the old tracker ",
          url: "HTTPS://Tracker.Example/T-306",
        },
      }),
    );
    expect(made.existing).toBe(false);
    const got = structured<{ issue: Got }>(
      await importer.client.callTool("iy_issue_get", {
        issue: "ext:vetra-code:T-306",
      }),
    ).issue;
    expect(got.origin).toEqual({
      createdAt: "2024-03-01T09:30:00.000Z",
      author: "Dana from the old tracker",
      url: "https://tracker.example/T-306",
    });
    expect(Date.parse(got.createdAt)).toBeGreaterThanOrEqual(before - 60_000);
    expect(got.createdBy).toContain("Importer");
    expect(got.createdBy).not.toContain("Dana");

    expect(
      structured<Created>(
        await importer.client.callTool("iy_issue_create", {
          title: "Imported again",
          project: "EX",
          externalRef: "vetra-code:T-306",
          origin: { createdAt: "2020-01-01", author: "Someone else" },
        }),
      ),
    ).toMatchObject({ existing: true, issue: { id: made.issue.id } });
    expect(
      structured<{ issue: Got }>(
        await importer.client.callTool("iy_issue_get", {
          issue: made.issue.ref,
        }),
      ).issue.origin,
    ).toEqual(got.origin);

    const plain = structured<Created>(
      await createWith(importer, "vetra-code:T-307", "Imported bare"),
    );
    expect(
      structured<{ issue: Got }>(
        await importer.client.callTool("iy_issue_get", {
          issue: plain.issue.ref,
        }),
      ).issue,
    ).not.toHaveProperty("origin");
  });

  it("refuse a start or due date that isn't a real day", async () => {
    for (const date of ["2024-02-30", "2023-02-29", "2024-04-31"])
      expect(
        errorOf(
          await importer.client.callTool("iy_issue_create", {
            title: "Impossible date",
            project: "EX",
            dueDate: date,
          }),
        ),
        date,
      ).toMatchObject({ code: "invalid_input", details: { field: "dueDate" } });
  });

  // AC 10-50
  it("refuse an origin without externalRef, or in another form", async () => {
    const origins: [Record<string, unknown>, string | undefined][] = [
      [{ author: "Dana" }, undefined],
      [{}, "vetra-code:T-308"],
      [{ createdAt: "2024-03-01T09:30:00" }, "vetra-code:T-308"],
      [{ createdAt: "01/03/2024" }, "vetra-code:T-308"],
      [{ author: "" }, "vetra-code:T-308"],
      [{ author: "   " }, "vetra-code:T-308"],
      [{ author: "x".repeat(201) }, "vetra-code:T-308"],
      [{ author: "Da\nna" }, "vetra-code:T-308"],
      [{ author: "\u202Eanad" }, "vetra-code:T-308"],
      [{ createdAt: "2024-02-30" }, "vetra-code:T-308"],
      [{ createdAt: "9999-12-31T23:59:59-23:59" }, "vetra-code:T-308"],
      [{ url: "javascript:alert(1)" }, "vetra-code:T-308"],
      [
        { url: `https://tracker.example/${"x".repeat(2000)}` },
        "vetra-code:T-308",
      ],
      [{ author: "Dana", extra: true }, "vetra-code:T-308"],
    ];
    for (const [origin, externalRef] of origins)
      expect(
        errorOf(
          await importer.client.callTool("iy_issue_create", {
            title: "Refused origin",
            project: "EX",
            origin,
            ...(externalRef ? { externalRef } : {}),
          }),
        ),
        JSON.stringify(origin),
      ).toMatchObject({ code: "invalid_input", details: { field: "origin" } });
    expect(
      structured<{ issues: Summary[] }>(
        await importer.client.callTool("iy_issue_list", {
          project: "EX",
          limit: 200,
        }),
      ).issues.filter((issue) => issue.title === "Refused origin"),
    ).toEqual([]);
  });

  type Related = { relations: { kind: string; issue: { id: string } }[] };
  /** The issue's relations as `[kind, issue id]`, once it has `count`. */
  const relationsOf = async (issue: string, count: number) =>
    (
      await until(
        async () =>
          structured<{ issue: Related }>(
            await importer.client.callTool("iy_issue_get", { issue }),
          ).issue.relations,
        (relations) => relations.length >= count,
        10_000,
      )
    ).map((relation) => [relation.kind, relation.issue.id]);
  const notFound = (result: Parameters<typeof errorOf>[0]) => {
    const { code, details } = errorOf(result);
    return { code, details };
  };

  // AC 10-51
  it("relate two imported issues by ext:, and answer an ext: ref nobody can see as an externalRef", async () => {
    const blocked = structured<Created>(
      await createWith(importer, "vetra-code:T-310", "Imported, blocked"),
    ).issue;
    const blocker = structured<Created>(
      await createWith(importer, "vetra-code:T-311", "Imported, blocking"),
    ).issue;
    const related = structured<WriteResult>(
      await importer.client.callTool("iy_issue_relate", {
        issue: "ext:vetra-code:T-310",
        kind: "blocked_by",
        target: "ext:vetra-code:T-311",
      }),
    );
    expect(related.applied).toEqual([
      { operation: "ADD_RELATION", documentId: blocker.id },
    ]);
    expect(await relationsOf(blocker.id, 1)).toEqual([["blocks", blocked.id]]);
    expect(await relationsOf(blocked.id, 1)).toEqual([
      ["blocked_by", blocker.id],
    ]);

    const unknown = {
      code: "not_found",
      details: { kind: "externalRef", ref: "vetra-code:T-399" },
    };
    for (const args of [
      { issue: "ext:vetra-code:T-310", target: "ext:vetra-code:T-399" },
      { issue: "ext:vetra-code:T-399", target: blocker.id },
    ])
      expect(
        notFound(
          await importer.client.callTool("iy_issue_relate", {
            ...args,
            kind: "blocked_by",
          }),
        ),
        args.issue,
      ).toEqual(unknown);
    expect(
      notFound(
        await importer.client.callTool("iy_issue_get", {
          issue: "ext:vetra-code:T-399",
        }),
      ),
    ).toEqual(unknown);
    expect(
      notFound(
        await scoped.client.callTool("iy_issue_get", {
          issue: "ext:vetra-code:T-310",
        }),
      ),
    ).toEqual({
      ...unknown,
      details: { kind: "externalRef", ref: "vetra-code:T-310" },
    });
  });

  // AC 10-52
  it("write a create's relations in the same call, and refuse a bad target before writing", async () => {
    const blocker = structured<Created>(
      await createWith(importer, "vetra-code:T-320", "Imported first"),
    ).issue;
    const key = (
      await until(
        async () =>
          structured<{ issue: Summary }>(
            await importer.client.callTool("iy_issue_get", {
              issue: blocker.id,
            }),
          ).issue.ref,
        (ref) => /^EX-\d+$/.test(ref),
        10_000,
      )
    ).toString();

    const spied = network(() => "send");
    let made: Created;
    const refused: ReturnType<typeof errorOf>[] = [];
    try {
      made = structured<Created>(
        await importer.client.callTool("iy_issue_create", {
          title: "Blocked from the start",
          project: "EX",
          externalRef: "vetra-code:T-321",
          relations: [
            { kind: "blocked_by", target: key },
            { kind: "relates", target: "ext:vetra-code:T-320" },
            { kind: "blocked_by", target: blocker.id },
          ],
        }),
      );
      expect(spied.count("iy_commit")).toBe(1);
      for (const relations of [
        [
          { kind: "relates", target: key },
          { kind: "blocks", target: "ext:vetra-code:T-398" },
        ],
        [{ kind: "relates", target: "ext:vetra-code:T-322" }],
        [
          { kind: "relates", target: key },
          { kind: "parent_of", target: key },
        ],
      ])
        refused.push(
          errorOf(
            await importer.client.callTool("iy_issue_create", {
              title: "Never made",
              project: "EX",
              externalRef: "vetra-code:T-322",
              relations,
            }),
          ),
        );
      expect(spied.count("iy_commit")).toBe(1);
    } finally {
      spied.restore();
    }
    expect(made.failed).toEqual([]);
    expect(made.applied).toEqual([
      { operation: "INIT_ISSUE", documentId: made.issue.id },
      { operation: "ADD_RELATION", documentId: made.issue.id },
      { operation: "ADD_RELATION", documentId: blocker.id },
    ]);
    expect(
      (await relationsOf(made.issue.id, 2)).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ).toEqual([
      ["blocked_by", blocker.id],
      ["relates", blocker.id],
    ]);
    expect(refused).toMatchObject([
      {
        code: "not_found",
        details: { kind: "externalRef", ref: "vetra-code:T-398", index: 1 },
      },
      { code: "invalid_input", details: { field: "relations", index: 0 } },
      { code: "invalid_input", details: { field: "relations", index: 1 } },
    ]);
  });

  // AC 10-58
  it("refuse to add a relation onto an archived issue or project, and still remove one", async () => {
    const live = structured<Created>(
      await createWith(importer, "vetra-code:T-330", "Live end"),
    ).issue;
    const gone = structured<Created>(
      await createWith(importer, "vetra-code:T-331", "Archived end"),
    ).issue;
    const shelved = await tracker.createProject(alice, workspace, "EZ");
    const inShelved = structured<Created>(
      await createWith(
        importer,
        "vetra-code:T-332",
        "In a shelved project",
        "EZ",
      ),
    ).issue;
    expect(
      structured<WriteResult>(
        await importer.client.callTool("iy_issue_relate", {
          issue: live.id,
          kind: "blocked_by",
          target: gone.id,
        }),
      ).applied,
    ).toEqual([{ operation: "ADD_RELATION", documentId: gone.id }]);
    const at = new Date().toISOString();
    await asMember(alice, gone.id, Issue.actions.archive({ at }));
    await asMember(alice, shelved, Project.actions.archiveProject({ at }));
    const before = await operationCount(gone.id);

    const spied = network(() => "send");
    const refused: ReturnType<typeof errorOf>[] = [];
    try {
      for (const [issue, kind, target] of [
        [live.id, "blocked_by", gone.id],
        [live.id, "duplicate_of", gone.id],
        [live.id, "relates", gone.id],
        [live.id, "blocked_by", inShelved.id],
        [gone.id, "blocked_by", live.id],
      ])
        refused.push(
          errorOf(
            await importer.client.callTool("iy_issue_relate", {
              issue,
              kind,
              target,
            }),
          ),
        );
      refused.push(
        errorOf(
          await importer.client.callTool("iy_issue_create", {
            title: "Never blocked",
            project: "EX",
            externalRef: "vetra-code:T-333",
            relations: [
              { kind: "relates", target: live.id },
              { kind: "blocked_by", target: "ext:vetra-code:T-331" },
            ],
          }),
        ),
      );
      expect(spied.count("iy_commit")).toBe(0);
    } finally {
      spied.restore();
    }
    const archived = { code: "denied", details: { reason: "archived" } };
    expect(refused).toMatchObject([
      archived,
      archived,
      archived,
      archived,
      archived,
      { ...archived, details: { reason: "archived", index: 1 } },
    ]);
    expect(await operationCount(gone.id)).toBe(before);

    expect(
      structured<WriteResult>(
        await importer.client.callTool("iy_issue_relate", {
          issue: live.id,
          kind: "blocked_by",
          target: gone.id,
          remove: true,
        }),
      ).applied,
    ).toEqual([{ operation: "REMOVE_RELATION", documentId: gone.id }]);
  });
});
