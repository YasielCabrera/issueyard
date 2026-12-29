import { latestWorking } from "../../../../packages/agent-sessions/src/index.js";
import { issueKey, type WorkspaceData } from "../../../lib/workspace.js";
import type { IssueQuery, IssueRef, IssueRow } from "../../../lib/index-api.js";
import type { OverlayRow } from "./compose.js";

// Use only documents the workspace provider admitted. Resolve links against
// that same set, just as the owner's index limits joins to readable issues.
export function localIssueRows(data: WorkspaceData, now = new Date()) {
  const projects = new Map(
    data.projects.map((p) => [p.header.id, p.state.global]),
  );
  const plans = new Map(data.plans.map((p) => [p.header.id, p.state.global]));
  const rows = new Map<string, IssueRow>();
  const text = new Map<string, string>();
  const agents = new Set(
    data.workspace.state.global.agents.map((a) => a.appKey),
  );
  for (const issue of data.issues) {
    const s = issue.state.global;
    const project = projects.get(s.projectId);
    if (!project || project.archivedAt || !s.title) continue;
    const id = issue.header.id;
    const agent = latestWorking(s, now);
    const status = project.statuses.find((st) => st.id === s.statusId);
    const key = issueKey(project.key, s.number, id);
    const linked = s.plans.filter((p) => !p.deletedAt);
    let openPlanCommentCount = 0;
    let readyPlanCount = 0;
    for (const { planId } of linked) {
      const plan = plans.get(planId);
      if (plan?.issueId !== id || plan.status !== "ACTIVE") continue;
      if (plan.reviewStatus === "READY") readyPlanCount++;
      openPlanCommentCount += plan.comments.filter(
        (c) => !c.deletedAt && !c.resolvedAt,
      ).length;
    }
    const actor = s.createdBy;
    rows.set(id, {
      id,
      projectId: s.projectId,
      key: s.number == null ? null : key,
      number: s.number,
      title: s.title,
      statusId: s.statusId,
      statusCategory: status?.category ?? "BACKLOG",
      sortKey: s.sortKey,
      priority: s.priority,
      assignees: s.assignees,
      agentId: agent?.agentId,
      agentUpdatedAt: agent?.updatedAt,
      labelIds: s.labelIds,
      estimate: s.estimate,
      startDate: s.startDate,
      dueDate: s.dueDate,
      cycleId: s.cycleId,
      initiativeId: s.initiativeId,
      parentId: s.parentId,
      parentChain: [],
      childCount: 0,
      childDoneCount: 0,
      relationCount: 0,
      blocked: false,
      source: s.source,
      githubRepo: s.github
        ? (s.github.owner + "/" + s.github.name).toLowerCase()
        : null,
      githubNumber: s.github?.number,
      githubState: s.github?.state,
      hasConflict: !!s.github?.conflict,
      prStates: s.links.flatMap((l) =>
        l.kind === "PULL_REQUEST" && l.state ? [l.state] : [],
      ),
      planCount: linked.length,
      readyPlanCount,
      openPlanCommentCount,
      commentCount: s.comments.filter((c) => !c.deletedAt).length,
      createdAt: s.createdAt,
      createdBy: actor.address,
      createdByKind: actor.githubLogin
        ? "GITHUB"
        : actor.appKey && agents.has(actor.appKey)
          ? "AGENT"
          : "HUMAN",
      updatedAt: issue.header.lastModifiedAtUtcIso,
      archivedAt: s.archivedAt,
      headOperationIndex: issue.operations.global.at(-1)?.index ?? -1,
    });
    text.set(id, [key, project.name, s.description].join(" ").toLowerCase());
  }
  for (const issue of data.issues) {
    const row = rows.get(issue.header.id);
    if (!row) continue;
    let parent = row.parentId ? rows.get(row.parentId) : undefined;
    if (parent && row.statusCategory !== "CANCELED") {
      parent.childCount++;
      if (row.statusCategory === "COMPLETED") parent.childDoneCount++;
    }
    const chain: IssueRef[] = [];
    while (parent && chain.length < 8 && parent.id !== row.id) {
      const { id, key, title, parentId } = parent;
      if (chain.some((p) => p.id === id)) break;
      chain.unshift({ id, key, title });
      parent = parentId ? rows.get(parentId) : undefined;
    }
    row.parentChain = chain;
    for (const link of issue.state.global.relations) {
      const target = rows.get(link.targetIssueId);
      if (!target) continue;
      target.relationCount++;
      row.relationCount++;
      if (
        link.kind === "BLOCKS" &&
        !row.archivedAt &&
        row.statusCategory !== "COMPLETED" &&
        row.statusCategory !== "CANCELED"
      )
        target.blocked = true;
    }
  }
  return { rows, text };
}

// Filter separately so changing a search or layout doesn't rebuild the local
// index. Keep unacknowledged writes on screen until Reactor supplies the row.
export function localMatches(
  local: ReturnType<typeof localIssueRows>,
  query: IssueQuery,
  overlays: ReadonlyMap<string, OverlayRow>,
) {
  const result = new Map<string, IssueRow>();
  const terms = query.search?.trim().toLowerCase().split(/\s+/) ?? [];
  const include = (row: IssueRow) => {
    if (!query.includeArchived && row.archivedAt) return;
    if (query.projectId && query.projectId !== row.projectId) return;
    if (query.subIssues === "TOP_LEVEL" && row.parentId) return;
    if (terms.length) {
      const text =
        row.title.toLowerCase() + " " + (local.text.get(row.id) ?? "");
      if (!terms.every((term) => text.includes(term))) return;
    }
    result.set(row.id, row);
  };
  for (const row of local.rows.values()) {
    const overlay = overlays.get(row.id);
    include(
      overlay && overlay.expectHead > row.headOperationIndex
        ? overlay.row
        : row,
    );
  }
  for (const [id, { row }] of overlays) if (!local.rows.has(id)) include(row);
  return result;
}
