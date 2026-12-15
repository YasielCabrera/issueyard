// 05 "Agent sessions", P20: the first agent session that starts on an issue
// with none working moves it to the project's agent-started status, once.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action } from "document-model";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentSessionRow } from "../../packages/agent-sessions/src/index.js";
import { ROSTERS } from "../../tests/harness/operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  BOT_KEY,
  fixture,
} from "../../tests/harness/operations/fixtures.js";
import {
  actions,
  apply,
  created,
} from "../../document-models/issue/v2/tests/helpers.js";
import { up } from "./processor.js";
import {
  AutomationService,
  startedFirstSession,
  type AutomationDB,
} from "./service.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const AT = "2026-12-14T10:00:00.000Z";
// Within 30 minutes of AT, so a session updated at AT still works.
const LATER = "2026-12-14T10:20:00.000Z";

const row = (overrides: Partial<AgentSessionRow> = {}): AgentSessionRow => ({
  id: "row-1",
  agentId: "agent-1",
  sessionId: "s1",
  state: "WORKING",
  note: null,
  tool: null,
  host: null,
  cwd: null,
  url: null,
  startedAt: AT,
  updatedAt: AT,
  finishedAt: null,
  ...overrides,
});

async function setup(agentWasSet = false) {
  const sent: { documentId: string; type: string; input: unknown }[] = [];
  db ??= createTestRelationalDb();
  const store = await db.createNamespace<AutomationDB>("Automation");
  await up(store);
  const service = new AutomationService(
    store,
    {
      execute: (documentId: string, _branch: string, actions: Action[]) => {
        for (const action of actions)
          sent.push({ documentId, type: action.type, input: action.input });
        return Promise.resolve();
      },
    },
    {
      hostKey: BOT_KEY,
      workspaceOfProject: () => Promise.resolve("w1"),
      info: () =>
        Promise.resolve({
          bot: { current: BOT_KEY, former: [] },
          botAddresses: [BOT_ADDRESS.toLowerCase()],
          rosters: ROSTERS,
          agentKeys: [],
        }),
    },
    {
      issuesInStatus: () => Promise.resolve([]),
      issuesWithLabel: () => Promise.resolve([]),
      relationsTo: () => Promise.resolve([]),
      childrenOf: () => Promise.resolve([]),
      archiveCandidates: () => Promise.resolve([]),
      issuesInCycle: () => Promise.resolve([]),
      issuesInInitiative: () => Promise.resolve([]),
    },
    {
      project: () =>
        Promise.resolve({
          statuses: [
            { id: "todo", category: "UNSTARTED" },
            { id: "doing", category: "STARTED" },
          ],
          deletedStatuses: [],
          autoArchive: { completedDays: 28, canceledDays: 7 },
          agentStartedStatusId: "doing",
        }),
      parentOf: () => Promise.resolve(undefined),
      lastParentChange: () => Promise.resolve(undefined),
      agentWasSet: () => Promise.resolve(agentWasSet),
    },
  );
  return { service, sent };
}

const setAgent = (
  input: Record<string, unknown>,
  state: Record<string, unknown>,
) =>
  fixture({
    documentId: "i1",
    documentType: "issueyard/issue",
    type: "SET_AGENT",
    input,
    signer: { address: ALICE, appKey: ALICE_KEY },
    state: { projectId: "p1", statusId: "todo", ...state },
    scopes: { header: { revision: { auth: 10 } } },
  });

const moves = (sent: { type: string; input: unknown }[]) =>
  sent
    .filter((entry) => entry.type === "SET_STATUS")
    .map((entry) => (entry.input as { statusId: string }).statusId);

describe("the agent-started move on Issue v2", () => {
  it("moves the issue when the first session starts, once", async () => {
    const { service, sent } = await setup();
    const started = setAgent(
      { id: "row-1", agentId: "agent-1", sessionId: "s1", at: AT },
      { agents: [row()] },
    );
    await service.onOperations([started, started]);
    expect(moves(sent)).toEqual(["doing"]);
  });

  it("doesn't move it for a second session, a repeat or a finish", async () => {
    const { service, sent } = await setup();
    await service.onOperations([
      setAgent(
        { id: "row-2", agentId: "agent-2", sessionId: null, at: LATER },
        {
          agents: [
            row(),
            row({
              id: "row-2",
              agentId: "agent-2",
              sessionId: null,
              startedAt: LATER,
            }),
          ],
        },
      ),
      setAgent(
        { id: "x", agentId: "agent-1", sessionId: "s1", at: LATER },
        { agents: [row({ updatedAt: LATER })] },
      ),
      setAgent(
        {
          id: "x",
          agentId: "agent-1",
          sessionId: "s1",
          state: "FINISHED",
          at: LATER,
        },
        { agents: [row({ state: "FINISHED", finishedAt: LATER })] },
      ),
    ]);
    expect(moves(sent)).toEqual([]);
  });

  it("moves it again when a session starts after every one finished", async () => {
    const { service, sent } = await setup();
    await service.onOperations([
      setAgent(
        { id: "x", agentId: "agent-1", sessionId: "s1", at: LATER },
        {
          agents: [
            row({ startedAt: LATER, updatedAt: LATER }),
            row({
              id: "row-0",
              sessionId: "s0",
              state: "FINISHED",
              finishedAt: AT,
            }),
          ],
        },
      ),
    ]);
    expect(moves(sent)).toEqual(["doing"]);
  });

  it("moves it when the only other working session had no update for 30 minutes", async () => {
    const { service, sent } = await setup();
    const input = {
      id: "row-2",
      agentId: "agent-2",
      sessionId: "s2",
      at: "2026-12-14T10:30:00.001Z",
    };
    // The reducer's own state: row-1 is stored working, but reads finished.
    const after = apply(
      created(),
      actions.setAgent({ id: "row-1", agentId: "agent-1", at: AT }),
      actions.setAgent(input),
    ).state.global;
    expect(after.agents.map((session) => session.state)).toEqual([
      "WORKING",
      "WORKING",
    ]);
    await service.onOperations([setAgent(input, { agents: after.agents })]);
    expect(moves(sent)).toEqual(["doing"]);
  });

  it("doesn't move it again when a quiet session reports again", async () => {
    const { service, sent } = await setup();
    const input = {
      id: "x",
      agentId: "agent-1",
      sessionId: "s1",
      at: "2026-12-14T12:00:00.000Z",
    };
    const after = apply(
      created(),
      actions.setAgent({ ...input, id: "row-1", at: AT }),
      actions.setAgent(input),
    ).state.global;
    expect(after.agents[0]).toMatchObject({ startedAt: AT });
    await service.onOperations([setAgent(input, { agents: after.agents })]);
    expect(moves(sent)).toEqual([]);
  });

  it("still reads an Issue v1 agent from the operations", async () => {
    const first = await setup(false);
    await first.service.onOperations([
      setAgent(
        { agentId: "agent-1", at: AT },
        { agent: { agentId: "agent-1", since: AT, note: null } },
      ),
    ]);
    expect(moves(first.sent)).toEqual(["doing"]);
    await db?.destroy();
    db = undefined;
    const again = await setup(true);
    await again.service.onOperations([
      setAgent(
        { agentId: "agent-2", at: AT },
        { agent: { agentId: "agent-2", since: AT, note: null } },
      ),
    ]);
    expect(moves(again.sent)).toEqual([]);
  });
});

describe("startedFirstSession", () => {
  it("needs the operation's own row, working since its time, and no other", () => {
    const input = { agentId: "agent-1", sessionId: "s1", at: AT };
    expect(startedFirstSession({ agents: [row()] }, input)).toBe(true);
    expect(
      startedFirstSession({ agents: [row()] }, { ...input, sessionId: null }),
    ).toBe(false);
    expect(
      startedFirstSession({ agents: [row({ startedAt: LATER })] }, input),
    ).toBe(false);
    expect(startedFirstSession({ agents: [] }, input)).toBe(false);
  });

  // AC 10-73
  it("counts no other session that works but had no update for 30 minutes", () => {
    const at = "2026-12-14T10:30:00.001Z";
    const input = { agentId: "agent-1", sessionId: "s1", at };
    const mine = row({ startedAt: at, updatedAt: at });
    const other = (updatedAt: string) =>
      row({ id: "row-0", agentId: "agent-0", startedAt: AT, updatedAt });
    expect(startedFirstSession({ agents: [other(AT), mine] }, input)).toBe(
      true,
    );
    expect(
      startedFirstSession(
        { agents: [other("2026-12-14T10:00:00.001Z"), mine] },
        input,
      ),
    ).toBe(false);
    expect(
      startedFirstSession({ agents: [mine] }, { ...input, state: "FINISHED" }),
    ).toBe(false);
  });
});
