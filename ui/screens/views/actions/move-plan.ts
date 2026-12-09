// 05 "Move to another project" for a selection: the mapping the dialog
// previews and one MOVE_TO_PROJECT per issue of each subtree, parent first.
import type { Action } from "document-model";
import { IssueV1 } from "../../../../document-models/index.js";
import type { IssueRow } from "../../../lib/index-api.js";
import {
  isAdmin,
  type LabelInfo,
  type ProjectInfo,
  type StatusInfo,
  type ViewsWorkspace,
} from "../model/workspace.js";

export type StatusMapping = {
  from: StatusInfo | undefined;
  to: StatusInfo;
  byDefault: boolean;
};

/** The target status of the same name ignoring case, else the target's default of the same category. */
export function mapStatus(
  source: ProjectInfo,
  target: ProjectInfo,
  statusId: string,
): StatusMapping {
  const from = source.statuses.find((s) => s.id === statusId);
  const named =
    from &&
    target.statuses.find(
      (s) => s.name.toLowerCase() === from.name.toLowerCase(),
    );
  if (named) return { from, to: named, byDefault: false };
  const category = from?.category ?? "UNSTARTED";
  const to =
    target.statuses.find((s) => s.category === category && s.isDefault) ??
    target.statuses.find((s) => s.category === category) ??
    target.statuses[0];
  return { from, to, byDefault: true };
}

/** Labels matched by name ignoring case; the rest are dropped and listed. */
export function mapLabels(
  source: ProjectInfo,
  target: ProjectInfo,
  labelIds: readonly string[],
) {
  const kept: string[] = [];
  const dropped: LabelInfo[] = [];
  for (const id of labelIds) {
    const label = source.labels.find((l) => l.id === id);
    if (!label) continue;
    const match = target.labels.find(
      (l) => l.name.toLowerCase() === label.name.toLowerCase(),
    );
    if (match) kept.push(match.id);
    else dropped.push(label);
  }
  return { kept, dropped };
}

/** An issue synced with GitHub stays in its repository's project in v1. */
export const isGitHubLinked = (row: IssueRow) =>
  row.source === "GITHUB" || row.githubNumber != null;

export type MovePlan = {
  /** Every issue that moves, parents before their children. */
  issues: IssueRow[];
  /** Status mappings shown in the preview, one per source status. */
  statuses: StatusMapping[];
  /** Labels the target lacks, by name. */
  dropped: LabelInfo[];
  /** Issues of the selection's subtrees that are linked to GitHub. */
  linked: IssueRow[];
  /** Selected issues in a restricted project, or a restricted target. */
  restricted: boolean;
};

/**
 * The selection and the descendants of each selected issue. A child sits
 * after its parent because a subtree's depth is its ancestor chain.
 */
export function planMove(
  selected: readonly IssueRow[],
  descendants: readonly IssueRow[],
  target: ProjectInfo,
  data: ViewsWorkspace,
): MovePlan {
  const byId = new Map<string, IssueRow>();
  for (const row of [...selected, ...descendants])
    if (row.projectId !== target.id) byId.set(row.id, row);
  const issues = [...byId.values()].sort(
    (a, b) => a.parentChain.length - b.parentChain.length,
  );
  const statuses = new Map<string, StatusMapping>();
  const dropped = new Map<string, LabelInfo>();
  for (const row of issues) {
    const source = data.projects.find((p) => p.id === row.projectId);
    if (!source) continue;
    const mapping = mapStatus(source, target, row.statusId);
    statuses.set(`${source.id}:${row.statusId}`, mapping);
    for (const label of mapLabels(source, target, row.labelIds).dropped)
      dropped.set(label.name.toLowerCase(), label);
  }
  return {
    issues,
    statuses: [...statuses.values()],
    dropped: [...dropped.values()],
    linked: issues.filter(isGitHubLinked),
    restricted:
      target.restricted ||
      issues.some(
        (row) => data.projects.find((p) => p.id === row.projectId)?.restricted,
      ),
  };
}

/** One MOVE_TO_PROJECT per issue, in the plan's order (05). */
export function moveActions(
  plan: MovePlan,
  target: ProjectInfo,
  data: ViewsWorkspace,
  at: string,
): { issueId: string; action: Action }[] {
  const moving = new Set(plan.issues.map((t) => t.id));
  return plan.issues.map((row) => {
    const source = data.projects.find((p) => p.id === row.projectId)!;
    return {
      issueId: row.id,
      action: IssueV1.actions.moveToProject({
        projectId: target.id,
        statusId: mapStatus(source, target, row.statusId).to.id,
        labelIds: mapLabels(source, target, row.labelIds).kept,
        parentId:
          row.parentId && moving.has(row.parentId) ? row.parentId : null,
        at,
      }),
    };
  });
}

/** 05 "Delete": native issues only, by their creator or an admin. */
export function canDelete(row: IssueRow, data: ViewsWorkspace) {
  if (isGitHubLinked(row)) return false;
  const admin = isAdmin(data.role);
  return (
    admin || (!!data.viewer && row.createdBy?.toLowerCase() === data.viewer)
  );
}
