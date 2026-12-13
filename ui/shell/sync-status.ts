import {
  useConnectionStates,
  type ConnectionStateSnapshot,
} from "@powerhousedao/reactor-browser";
import { atLeast, type ProjectDocument, type Role } from "../lib/workspace.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import { t } from "../strings/index.js";

export type SyncStatus =
  | { kind: "synced" }
  | { kind: "connecting" }
  | { kind: "offline" }
  | { kind: "signIn" }
  | {
      kind: "github";
      repositories: number;
      projectKey: string;
      canFix: boolean;
    };

/**
 * Where sync stands (12 §4.1). A remote of the browser reactor that the
 * owner refused needs a new sign-in; one that failed or is retrying is
 * offline; one that is `disconnected` was shut down, as when its drive is
 * removed, and counts for nothing. Then come GitHub sync errors in the open
 * workspace's projects, then a first connection under way. A Connect with no
 * remotes, as on the desktop where the local Switchboard syncs, reads as
 * synced.
 */
export function syncStatus(
  connections: Iterable<ConnectionStateSnapshot>,
  projects: readonly ProjectDocument[],
  role: Role | null,
): SyncStatus {
  const live = [...connections].filter((c) => c.state !== "disconnected");
  if (live.some((c) => c.state === "error" && c.requiresAuth))
    return { kind: "signIn" };
  if (live.some((c) => c.state === "error" || c.state === "reconnecting"))
    return { kind: "offline" };
  let repositories = 0;
  let projectKey: string | undefined;
  for (const project of projects) {
    const {
      archivedAt,
      key,
      repositories: bound,
      syncStatus,
    } = project.state.global;
    if (archivedAt) continue;
    const failing = bound.filter((repository) =>
      syncStatus.some(
        (status) => status.repositoryId === repository.id && status.lastError,
      ),
    ).length;
    if (failing === 0) continue;
    repositories += failing;
    projectKey ??= key;
  }
  if (projectKey !== undefined)
    return {
      kind: "github",
      repositories,
      projectKey,
      canFix: atLeast(role, "admin"),
    };
  if (live.some((c) => c.state === "connecting")) return { kind: "connecting" };
  return { kind: "synced" };
}

export function useSyncStatus(): SyncStatus {
  const connections = useConnectionStates();
  const workspace = useOptionalWorkspace();
  return syncStatus(
    connections.values(),
    workspace?.projects ?? [],
    workspace?.role ?? null,
  );
}

/** Whether the person can act on the status, which badges the avatar. */
export const needsAttention = (status: SyncStatus) =>
  status.kind === "offline" ||
  status.kind === "signIn" ||
  (status.kind === "github" && status.canFix);

export function syncLabel(status: SyncStatus): string {
  switch (status.kind) {
    case "synced":
      return t("sync.synced");
    case "connecting":
      return t("sync.connecting");
    case "offline":
      return t("sync.offline");
    case "signIn":
      return t("sync.signIn");
    case "github":
      return t("sync.github.failed", { count: status.repositories });
  }
}
