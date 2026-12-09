// The sub-issue tree of one project (05 "Sub-issues"): a parent is in the
// same project, and a chain from a root to its deepest descendant has at most
// 8 levels. The UI refuses loops and depth before dispatching SET_PARENT.
import type { IssueDocument } from "../../lib/workspace.js";

export const MAX_LEVELS = 8;

type Tree = Map<string, IssueDocument>;
const treeOf = (issues: readonly IssueDocument[]): Tree =>
  new Map(issues.map((t) => [t.header.id, t]));

/** The ancestors of `id`, nearest first; stops at a loop. */
export function ancestorsOf(
  id: string,
  issues: readonly IssueDocument[],
): IssueDocument[] {
  const tree = treeOf(issues);
  const chain: IssueDocument[] = [];
  const seen = new Set([id]);
  let parentId = tree.get(id)?.state.global.parentId;
  while (parentId && !seen.has(parentId)) {
    const parent = tree.get(parentId);
    if (!parent) break;
    chain.push(parent);
    seen.add(parentId);
    parentId = parent.state.global.parentId;
  }
  return chain;
}

/** The children of `id`, ordered by sort key. */
export function childrenOf(id: string, issues: readonly IssueDocument[]) {
  return issues
    .filter((t) => t.state.global.parentId === id && t.header.id !== id)
    .sort((a, b) =>
      a.state.global.sortKey === b.state.global.sortKey
        ? a.header.id.localeCompare(b.header.id)
        : a.state.global.sortKey < b.state.global.sortKey
          ? -1
          : 1,
    );
}

/** `id` and every descendant, parent first. */
export function subtreeOf(
  id: string,
  issues: readonly IssueDocument[],
): IssueDocument[] {
  const tree = treeOf(issues);
  const root = tree.get(id);
  if (!root) return [];
  const out = [root];
  const seen = new Set([id]);
  for (let i = 0; i < out.length; i++) {
    for (const child of childrenOf(out[i].header.id, issues)) {
      if (seen.has(child.header.id)) continue;
      seen.add(child.header.id);
      out.push(child);
    }
  }
  return out;
}

/** Levels from `id` down to its deepest descendant, itself included. */
export function heightOf(
  id: string,
  issues: readonly IssueDocument[],
  seen = new Set<string>(),
): number {
  if (seen.has(id)) return 0;
  seen.add(id);
  const below = childrenOf(id, issues).map((c) =>
    heightOf(c.header.id, issues, seen),
  );
  return 1 + Math.max(0, ...below);
}

/** Levels from the root down to `id`, itself included. */
export const depthOf = (id: string, issues: readonly IssueDocument[]) =>
  ancestorsOf(id, issues).length + 1;

/** The issues `child` may take as parent: same project, no loop, at most 8 levels. */
export function parentCandidates(
  child: IssueDocument,
  issues: readonly IssueDocument[],
) {
  const below = new Set(
    subtreeOf(child.header.id, issues).map((t) => t.header.id),
  );
  const height = heightOf(child.header.id, issues);
  return issues.filter(
    (t) =>
      t.state.global.projectId === child.state.global.projectId &&
      !below.has(t.header.id) &&
      depthOf(t.header.id, issues) + height <= MAX_LEVELS,
  );
}

/** The issues "Add existing" offers under `parent` (05 "Sub-issues"). */
export function childCandidates(
  parent: IssueDocument,
  issues: readonly IssueDocument[],
) {
  const above = new Set([
    parent.header.id,
    ...ancestorsOf(parent.header.id, issues).map((t) => t.header.id),
  ]);
  const depth = depthOf(parent.header.id, issues);
  return issues.filter(
    (t) =>
      t.state.global.projectId === parent.state.global.projectId &&
      !above.has(t.header.id) &&
      t.state.global.parentId !== parent.header.id &&
      depth + heightOf(t.header.id, issues) <= MAX_LEVELS,
  );
}
