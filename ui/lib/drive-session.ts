import { driveText } from "../strings/drive.js";
import type { Action } from "document-model";
import {
  atLeast,
  issueKey,
  type WorkspaceData,
  type FileNode,
  type IssueDocument,
  type ProjectDocument,
} from "./workspace.js";
import { storedAddress, type Organization } from "./organization-owner.js";

export type DriveScope = Omit<WorkspaceData, "slug">;
export type LocalRow = {
  id: string;
  key: string;
  title: string;
  statusId: string;
  projectId: string;
  search: string;
  sortKey: string;
};

function primaryProjects({ workspace, driveId }: DriveScope) {
  const seen = new Set<string>();
  const allowed = new Set<string>();
  for (const entry of workspace.state.global.projects) {
    const { projectId } = entry;
    if (
      !seen.has(projectId) &&
      entry.driveId === driveId &&
      !entry.restricted &&
      !entry.rosterId &&
      !entry.archived
    )
      allowed.add(projectId);
    else allowed.delete(projectId);
    seen.add(projectId);
  }
  return allowed;
}

/** Restrict every relationship before filtering, counting or rendering the primary drive. */
export function scopeDrive(
  data: DriveScope,
  organization: Organization,
): DriveScope {
  const { workspace, me, role } = data;
  const state = workspace.state.global;
  if (
    !me ||
    !role ||
    organization.workspaceId !== workspace.header.id ||
    organization.driveId !== data.driveId ||
    state.switchboard.appKey !== organization.appKey ||
    !state.switchboard.url ||
    storedAddress(state.switchboard.url) !== organization.origin
  )
    throw new Error(driveText("drive.scope.mismatch"));
  const registered = primaryProjects(data);
  const projects = data.projects.filter(
    (p) =>
      registered.has(p.header.id) &&
      p.state.global.workspaceId === workspace.header.id &&
      !p.state.global.restricted,
  );
  const ids = new Set(projects.map((p) => p.header.id));
  const issues = data.issues.filter((x) => ids.has(x.state.global.projectId));
  const visible = new Set(issues.map((x) => x.header.id));
  const plans = data.plans.filter((p) => visible.has(p.state.global.issueId));
  return { ...data, projects, issues, plans };
}

/** Document IDs are authoritative even while two organizations both have APP-1. */
export function localRows(
  issues: readonly IssueDocument[],
  projects: readonly ProjectDocument[],
): LocalRow[] {
  const selected = new Map(
    projects
      .filter((p) => !p.state.global.archivedAt)
      .map((p) => [p.header.id, p.state.global]),
  );
  const rows: LocalRow[] = [];
  for (const issue of issues) {
    const state = issue.state.global;
    const project = selected.get(state.projectId);
    if (!project || state.archivedAt || !state.title) continue;
    const id = issue.header.id;
    const key = issueKey(project.key, state.number, id);
    rows.push({
      id,
      key,
      projectId: state.projectId,
      statusId: state.statusId,
      title: state.title,
      sortKey: state.sortKey,
      search: [key, state.title, state.description, project.name]
        .join(" ")
        .toLowerCase(),
    });
  }
  return rows.sort((a, b) =>
    a.sortKey === b.sortKey
      ? a.id.localeCompare(b.id)
      : a.sortKey < b.sortKey
        ? -1
        : 1,
  );
}

export function filterRows(
  rows: readonly LocalRow[],
  query: string,
  projectId: string,
  statusId: string,
) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return rows.filter(
    (row) =>
      (!projectId || row.projectId === projectId) &&
      (!statusId || row.statusId === statusId) &&
      words.every((word) => row.search.includes(word)),
  );
}

export function issueTarget(
  scope: DriveScope,
  id: string,
  action: Action,
  issue = scope.issues.find((i) => i.header.id === id),
) {
  const project = scope.projects.find(
    (p) => p.header.id === issue?.state.global.projectId,
  );
  if (
    !issue ||
    !project ||
    !scope.me ||
    !scope.role ||
    !primaryProjects(scope).has(project.header.id) ||
    project.state.global.restricted ||
    project.state.global.workspaceId !== scope.workspace.header.id
  )
    throw new Error(driveText("drive.scope.outside"));
  const input = action.input as Record<string, unknown>;
  if (
    action.type === "ADD_COMMENT" &&
    (input.internal === false || atLeast(scope.role, "member")) &&
    !issue.state.global.archivedAt &&
    !project.state.global.archivedAt
  )
    return;
  const github = issue.state.global.github;
  if (
    !atLeast(scope.role, "member") ||
    issue.state.global.archivedAt ||
    project.state.global.archivedAt
  )
    throw new Error(driveText("drive.scope.edit"));
  if (
    action.type === "SET_STATUS" &&
    project.state.global.statuses.some((s) => s.id === input.statusId)
  )
    return;
  if (
    ["SET_TITLE", "SET_DESCRIPTION"].includes(action.type) &&
    !(
      github?.tracking === "TRACKED" &&
      project.state.global.repositories.some(
        (r) => r.id === github.repositoryId && r.syncMode === "IMPORT",
      )
    )
  )
    return;
  throw new Error(driveText("drive.scope.change"));
}

// Index the admitted targets once per workspace snapshot. A stale command,
// copied row or another open drive cannot nominate an arbitrary document.
export function driveTargets(scope: DriveScope, files: readonly FileNode[]) {
  const issues = new Map(scope.issues.map((doc) => [doc.header.id, doc]));
  const documents = new Set([
    scope.workspace.header.id,
    ...issues.keys(),
    ...scope.projects.map((p) => p.header.id),
    ...scope.plans.map((p) => p.header.id),
  ]);
  for (const file of files) {
    if (
      file.kind === "file" &&
      file.documentType &&
      [
        "issueyard/view",
        "issueyard/dashboard",
        "issueyard/initiative",
      ].includes(file.documentType)
    )
      documents.add(file.id);
  }
  return {
    documents,
    validate(id: string, actions: readonly Action[]) {
      const issue = issues.get(id);
      if (!documents.has(id)) throw new Error(driveText("drive.scope.outside"));
      if (issue)
        for (const action of actions) {
          if (
            [
              "SET_TITLE",
              "SET_STATUS",
              "SET_DESCRIPTION",
              "ADD_COMMENT",
            ].includes(action.type)
          )
            issueTarget(scope, id, action, issue);
        }
    },
  };
}
