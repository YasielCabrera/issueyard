// 05 "Move to another project": the mapping the dialog previews and the
// operations that carry it out.
import { Issue } from "document-models/issue";
import { defaultStatus } from "../../lib/statuses.js";
import type {
  Label,
  ProjectState,
  Status,
  IssueAction,
  IssueDocument,
} from "../../lib/workspace.js";

export type StatusMapping = {
  from: Status | undefined;
  to: Status;
  byDefault: boolean;
};

/** The target status with the same name ignoring case, else the target's default of the same category. */
export function mapStatus(
  source: { statuses: readonly Status[] },
  target: { statuses: readonly Status[] },
  statusId: string,
): StatusMapping | undefined {
  const from = source.statuses.find((s) => s.id === statusId);
  const named =
    from &&
    target.statuses.find(
      (s) => s.name.toLowerCase() === from.name.toLowerCase(),
    );
  if (named) return { from, to: named, byDefault: false };
  const to =
    defaultStatus(target.statuses, from?.category ?? "UNSTARTED") ??
    target.statuses.at(0);
  return to && { from, to, byDefault: true };
}

/** Labels matched by name ignoring case; the rest are dropped and listed. */
export function mapLabels(
  source: { labels: readonly Label[] },
  target: { labels: readonly Label[] },
  labelIds: readonly string[],
) {
  const kept: string[] = [];
  const dropped: Label[] = [];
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

/** MOVE_TO_PROJECT for each issue of the subtree, parent first (05). */
export function moveActions(
  subtree: readonly IssueDocument[],
  source: ProjectState,
  target: ProjectState & { id: string },
  at: string,
): { issueId: string; action: IssueAction }[] {
  const moving = new Set(subtree.map((t) => t.header.id));
  return subtree.map((issue) => {
    const state = issue.state.global;
    const status = mapStatus(source, target, state.statusId);
    return {
      issueId: issue.header.id,
      action: Issue.actions.moveToProject({
        projectId: target.id,
        statusId: status?.to.id ?? state.statusId,
        labelIds: mapLabels(source, target, state.labelIds).kept,
        parentId:
          state.parentId && moving.has(state.parentId) ? state.parentId : null,
        at,
      }),
    };
  });
}
