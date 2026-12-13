// The sync line of the account menu and the avatar's badge (12 §4.1).
import type { ConnectionStateSnapshot } from "@powerhousedao/reactor-browser";
import { describe, expect, it } from "vitest";
import type { ProjectDocument } from "../lib/workspace.js";
import { project } from "../screens/testing/documents.js";
import { needsAttention, syncLabel, syncStatus } from "./sync-status.js";

const remote = (
  state: ConnectionStateSnapshot["state"],
  requiresAuth = false,
) => ({ state, requiresAuth }) as ConnectionStateSnapshot;

function withRepositories(
  key: string,
  repositories: { id: string; error: string | null }[],
  bound = repositories.map((r) => r.id),
): ProjectDocument {
  const doc = project({ key });
  Object.assign(doc.state.global, {
    repositories: bound.map((id) => ({ id })),
    syncStatus: repositories.map((r) => ({
      repositoryId: r.id,
      lastError: r.error,
    })),
  });
  return doc;
}

describe("syncStatus", () => {
  it("is synced with no remotes, as on the desktop", () => {
    expect(syncStatus([], [], "owner")).toEqual({ kind: "synced" });
  });

  it("is connecting during a first connection, offline while a remote fails or retries, and ignores a shut-down remote", () => {
    const status = (...states: ConnectionStateSnapshot[]) =>
      syncStatus(states, [], "owner").kind;
    expect(status(remote("connected"), remote("connecting"))).toBe(
      "connecting",
    );
    expect(status(remote("connected"), remote("reconnecting"))).toBe("offline");
    expect(status(remote("connected"), remote("error"))).toBe("offline");
    expect(status(remote("connected"), remote("disconnected"))).toBe("synced");
  });

  it("asks for a new sign-in when the owner refuses the credential", () => {
    expect(
      syncStatus([remote("reconnecting"), remote("error", true)], [], "owner"),
    ).toEqual({ kind: "signIn" });
  });

  it("counts the bound repositories whose GitHub sync failed, in projects that aren't archived", () => {
    const archived = withRepositories("OLD", [{ id: "r9", error: "gone" }]);
    archived.state.global.archivedAt = "2026-12-01T00:00:00.000Z";
    const projects = [
      withRepositories("IY", [{ id: "r1", error: null }]),
      archived,
      withRepositories("API", [
        { id: "r2", error: "token expired" },
        { id: "r3", error: "rate limited" },
      ]),
      withRepositories("WEB", [{ id: "r4", error: "token expired" }]),
      withRepositories("GONE", [{ id: "r5", error: "unbound" }], []),
    ];
    expect(syncStatus([remote("connecting")], projects, "admin")).toEqual({
      kind: "github",
      repositories: 3,
      projectKey: "API",
      canFix: true,
    });
    expect(syncStatus([remote("error")], projects, "admin")).toEqual({
      kind: "offline",
    });
  });
});

describe("needsAttention", () => {
  const failing = [withRepositories("API", [{ id: "r1", error: "expired" }])];
  it("badges what the person can act on", () => {
    expect(needsAttention(syncStatus([], [], "member"))).toBe(false);
    expect(needsAttention(syncStatus([remote("connecting")], [], null))).toBe(
      false,
    );
    expect(needsAttention(syncStatus([remote("error")], [], null))).toBe(true);
    expect(needsAttention(syncStatus([remote("error", true)], [], null))).toBe(
      true,
    );
    expect(needsAttention(syncStatus([], failing, "admin"))).toBe(true);
    expect(needsAttention(syncStatus([], failing, "member"))).toBe(false);
  });
});

describe("syncLabel", () => {
  it("counts repositories in the plural", () => {
    const label = (count: number) =>
      syncLabel({
        kind: "github",
        repositories: count,
        projectKey: "IY",
        canFix: true,
      });
    expect(label(1)).toBe("GitHub sync failed in 1 repository");
    expect(label(2)).toBe("GitHub sync failed in 2 repositories");
  });
});
