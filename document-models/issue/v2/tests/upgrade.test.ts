import type { Action } from "document-model";
import { describe, expect, it } from "vitest";
import { ALICE, AT, LATER, signedBy } from "../../../shared/testing.js";
import { IssueV1, IssueV2, issueUpgradeManifest } from "../../index.js";
import { v2 } from "../../upgrades/v2.js";
import { initInput } from "./helpers.js";

const upgrade = (document: ReturnType<typeof IssueV1.utils.createDocument>) =>
  v2.upgradeReducer(document as never, {} as Action) as ReturnType<
    typeof IssueV2.utils.createDocument
  >;

const v1Issue = (...actions: Parameters<typeof IssueV1.reducer>[1][]) =>
  actions.reduce(
    (document, action) => IssueV1.reducer(document, action),
    IssueV1.reducer(
      IssueV1.utils.createDocument(),
      signedBy(IssueV1.actions.initIssue(initInput), ALICE),
    ),
  );

describe("the upgrade from Issue v1 to v2 (03 Schema evolution)", () => {
  it("is listed in the manifest", () => {
    expect(issueUpgradeManifest.supportedVersions).toEqual([1, 2]);
    expect(issueUpgradeManifest.latestVersion).toBe(2);
    expect(v2.toVersion).toBe(2);
  });

  // AC 10-69
  it("turns v1's agent into one working session", () => {
    const upgraded = upgrade(
      v1Issue(
        IssueV1.actions.setAgent({ agentId: "agent-1", note: "on it", at: AT }),
      ),
    );
    expect(upgraded.state.global).not.toHaveProperty("agent");
    expect(upgraded.state.global.agents).toStrictEqual([
      {
        id: "agent-v1",
        agentId: "agent-1",
        sessionId: null,
        state: "WORKING",
        note: "on it",
        tool: null,
        host: null,
        cwd: null,
        url: null,
        startedAt: AT,
        updatedAt: AT,
        finishedAt: null,
      },
    ]);
    expect(upgraded.state.global.title).toBe(initInput.title);
    expect(upgraded.initialState.global).not.toHaveProperty("agent");
    expect(upgraded.initialState.global.agents).toStrictEqual([]);
  });

  it("gives an issue with no agent no sessions", () => {
    const document = v1Issue(
      IssueV1.actions.setAgent({ agentId: "agent-1", at: AT }),
      IssueV1.actions.clearAgent({ at: LATER }),
    );
    expect(upgrade(document).state.global.agents).toStrictEqual([]);
  });

  it("leaves a document v2 operations apply to", () => {
    const upgraded = upgrade(
      v1Issue(IssueV1.actions.setAgent({ agentId: "agent-1", at: AT })),
    );
    const document = IssueV2.reducer(
      IssueV2.reducer(
        upgraded,
        IssueV2.actions.setAgent({
          id: "unused",
          agentId: "agent-1",
          state: "FINISHED",
          note: "done",
          at: LATER,
        }),
      ),
      IssueV2.actions.clearAgent({ id: "agent-v1", at: LATER }),
    );
    expect(
      document.operations.global.slice(-2).map((operation) => operation.error),
    ).toEqual([undefined, undefined]);
    expect(document.state.global.agents).toStrictEqual([]);
  });

  // Within 30 minutes of its report, so v1's agent still works.
  const SOON = "2026-12-01T10:20:00.000Z";

  it("gives v1's agent the session id its next report brings", () => {
    const upgraded = upgrade(
      v1Issue(IssueV1.actions.setAgent({ agentId: "agent-1", at: AT })),
    );
    const document = IssueV2.reducer(
      upgraded,
      IssueV2.actions.setAgent({
        id: "row-new",
        agentId: "agent-1",
        sessionId: "session-1",
        tool: "codex",
        at: SOON,
      }),
    );
    expect(document.state.global.agents).toStrictEqual([
      expect.objectContaining({
        id: "agent-v1",
        sessionId: "session-1",
        tool: "codex",
        state: "WORKING",
        startedAt: AT,
        updatedAt: SOON,
      }),
    ]);
  });
});
