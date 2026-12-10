import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  LATER,
  expectNoOp,
  expectRejected,
} from "../../../shared/testing.js";
import { WorkspaceV1 } from "../../index.js";

const { actions, reducer, utils } = WorkspaceV1;

const entry = {
  id: "agent-1",
  label: "Claude Code on alice-laptop",
  appKey: "did:key:agent",
  onBehalfOf: ALICE,
  access: "ISSUES" as const,
  mayPostToGitHub: false,
  client: "issueyard-mcp",
  createdAt: AT,
};

const registered = () =>
  reducer(utils.createDocument(), actions.registerAgent({ entry, at: AT }));

describe("agent operations", () => {
  it("registers an agent and ignores an identical replay", () => {
    const document = registered();
    expect(document.state.global.agents).toEqual([
      {
        ...entry,
        onBehalfOf: ALICE.toLowerCase(),
        defaultProjectId: null,
        projectIds: null,
        expiresAt: null,
        revokedAt: null,
      },
    ]);
    expectNoOp(reducer, document, actions.registerAgent({ entry, at: LATER }));
  });

  it("stores a registration that omits the optional entry fields", () => {
    const document = reducer(
      utils.createDocument(),
      actions.registerAgent({
        entry: {
          id: "agent-2",
          label: "Bare",
          appKey: "did:key:bare",
          onBehalfOf: ALICE,
          access: "READ_ONLY",
          mayPostToGitHub: false,
          createdAt: AT,
        },
        at: AT,
      }),
    );
    expect(document.state.global.agents[0]).toMatchObject({
      client: null,
      defaultProjectId: null,
      projectIds: null,
      expiresAt: null,
      revokedAt: null,
    });
  });

  it("refuses a second agent that reuses the id or the key", () => {
    const document = registered();
    expectRejected(
      reducer,
      document,
      actions.registerAgent({
        entry: { ...entry, appKey: "did:key:other" },
        at: LATER,
      }),
      "DuplicateAgentKey",
    );
    expectRejected(
      reducer,
      document,
      actions.registerAgent({
        entry: { ...entry, id: "agent-2" },
        at: LATER,
      }),
      "DuplicateAgentKey",
    );
  });

  it("updates the fields it is given and clears the optional ones with null", () => {
    const document = registered();
    const labeled = reducer(
      document,
      actions.updateAgent({ id: "agent-1", label: "Renamed", at: LATER }),
    );
    expect(labeled.state.global.agents[0]).toMatchObject({
      label: "Renamed",
      access: "ISSUES",
      mayPostToGitHub: false,
    });
    const changed = reducer(
      labeled,
      actions.updateAgent({
        id: "agent-1",
        access: "READ_ONLY",
        mayPostToGitHub: true,
        defaultProjectId: "project-1",
        expiresAt: LATER,
        at: LATER,
      }),
    );
    expect(changed.state.global.agents[0]).toMatchObject({
      access: "READ_ONLY",
      mayPostToGitHub: true,
      defaultProjectId: "project-1",
      expiresAt: LATER,
    });
    const cleared = reducer(
      changed,
      actions.updateAgent({
        id: "agent-1",
        defaultProjectId: null,
        expiresAt: null,
        at: LATER,
      }),
    );
    expect(cleared.state.global.agents[0]).toMatchObject({
      defaultProjectId: null,
      expiresAt: null,
      label: "Renamed",
    });
    expectRejected(
      reducer,
      document,
      actions.updateAgent({ id: "missing", label: "No", at: LATER }),
      "AgentNotFound",
    );
  });

  it("limits an agent to projects, and null gives it every project again", () => {
    const scoped = reducer(
      utils.createDocument(),
      actions.registerAgent({
        entry: { ...entry, projectIds: ["project-1", "project-2"] },
        at: AT,
      }),
    );
    expect(scoped.state.global.agents[0].projectIds).toEqual([
      "project-1",
      "project-2",
    ]);
    expectNoOp(
      reducer,
      scoped,
      actions.registerAgent({
        entry: { ...entry, projectIds: ["project-1", "project-2"] },
        at: LATER,
      }),
    );
    expectRejected(
      reducer,
      scoped,
      actions.registerAgent({
        entry: { ...entry, projectIds: ["project-1"] },
        at: LATER,
      }),
      "DuplicateAgentKey",
    );
    const narrowed = reducer(
      scoped,
      actions.updateAgent({
        id: "agent-1",
        projectIds: ["project-2"],
        at: LATER,
      }),
    );
    expect(narrowed.state.global.agents[0].projectIds).toEqual(["project-2"]);
    const untouched = reducer(
      narrowed,
      actions.updateAgent({ id: "agent-1", label: "Renamed", at: LATER }),
    );
    expect(untouched.state.global.agents[0].projectIds).toEqual(["project-2"]);
    const all = reducer(
      untouched,
      actions.updateAgent({ id: "agent-1", projectIds: null, at: LATER }),
    );
    expect(all.state.global.agents[0].projectIds).toBeNull();
  });

  it("revokes an agent once and keeps the first time", () => {
    const document = reducer(
      registered(),
      actions.revokeAgent({ id: "agent-1", at: LATER }),
    );
    expect(document.state.global.agents[0].revokedAt).toBe(LATER);
    const again = reducer(
      document,
      actions.revokeAgent({ id: "agent-1", at: "2026-12-03T10:00:00.000Z" }),
    );
    expect(again.state.global.agents[0].revokedAt).toBe(LATER);
    expectRejected(
      reducer,
      utils.createDocument(),
      actions.revokeAgent({ id: "agent-1", at: LATER }),
      "AgentNotFound",
    );
  });
});
