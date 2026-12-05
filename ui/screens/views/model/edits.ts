// What a drop, a context-menu choice or a bulk change dispatches (06 "Drag and
// drop", "Selection and bulk edit"): one plan per ticket, with the actions
// that undo it. A plan's actions are one undo unit.
import type { Action } from "document-model";
import { TicketV1 } from "../../../../document-models/index.js";
import type { Priority, TicketRow } from "../../../lib/index-api.js";
import type { GroupBy } from "./display.js";
import { mergeKey, projectById, type ViewsWorkspace } from "./workspace.js";

export type TicketEdit = {
  ticketId: string;
  row: TicketRow;
  actions: Action[];
  undo: Action[];
  /** The ticket fields the plan writes, for the local overlay. */
  patch: Partial<TicketRow>;
};
export type Skipped = { row: TicketRow; reason: Refusal };
export type Refusal =
  | { kind: "missingStatus"; project: string; status: string }
  | { kind: "missingLabel"; project: string; label: string }
  | { kind: "otherProjectCycle" }
  | { kind: "notDroppable" };
export type EditPlan = { edits: TicketEdit[]; skipped: Skipped[] };

const actions = TicketV1.actions;
const now = () => new Date().toISOString();
const valueOf = (key: string) => key.slice(key.indexOf(":") + 1);

/** A cycle belongs to one project: a ticket can only join its own project's (09). */
const inProject = (row: TicketRow, cycleId: string, data: ViewsWorkspace) =>
  !!projectById(data, row.projectId)?.cycles.some((c) => c.id === cycleId);

function edit(
  row: TicketRow,
  forward: Action[],
  undo: Action[],
  patch: Partial<TicketRow>,
): TicketEdit {
  return { ticketId: row.id, row, actions: forward, undo, patch };
}

const assigneeInput = (value: string) =>
  value.startsWith("gh:")
    ? { githubLogin: value.slice(3) }
    : { address: value };

/** The status of `row`'s own project behind a group value: an id, or a merge key in workspace scope. */
function statusFor(
  row: TicketRow,
  value: string,
  workspaceScope: boolean,
  data: ViewsWorkspace,
) {
  const project = projectById(data, row.projectId);
  return project?.statuses.find((s) =>
    workspaceScope ? mergeKey(s) === value : s.id === value,
  );
}

/**
 * The operations that move `rows` from their group to `target` for one group
 * field (06 "Drag and drop" table). `sortKeys` gives each row its new sort
 * key, in manual ordering; otherwise rows keep theirs.
 */
export function planGroupMove(options: {
  rows: readonly TicketRow[];
  field: GroupBy;
  from: string;
  to: string;
  sortKeys: readonly (string | null)[] | null;
  workspaceScope: boolean;
  data: ViewsWorkspace;
}): EditPlan {
  const { field, from, to, data } = options;
  const plan: EditPlan = { edits: [], skipped: [] };
  options.rows.forEach((row, index) => {
    const sortKey = options.sortKeys?.[index] ?? row.sortKey;
    const at = now();
    switch (field) {
      case "status": {
        const status = statusFor(
          row,
          valueOf(to),
          options.workspaceScope,
          data,
        );
        if (!status || to === "status:none") {
          const project = projectById(data, row.projectId);
          const name = statusesNamed(valueOf(to), data);
          plan.skipped.push({
            row,
            reason: {
              kind: "missingStatus",
              project: project?.key ?? "",
              status: name,
            },
          });
          return;
        }
        plan.edits.push(
          edit(
            row,
            [actions.setStatus({ statusId: status.id, sortKey, at })],
            [
              actions.setStatus({
                statusId: row.statusId,
                sortKey: row.sortKey,
                at,
              }),
            ],
            { statusId: status.id, statusCategory: status.category, sortKey },
          ),
        );
        return;
      }
      case "priority": {
        const priority = valueOf(to) as Priority;
        const forward: Action[] = [actions.setPriority({ priority, at })];
        const undo: Action[] = [
          actions.setPriority({ priority: row.priority, at }),
        ];
        if (options.sortKeys) {
          forward.push(actions.setSortKey({ sortKey, at }));
          undo.unshift(actions.setSortKey({ sortKey: row.sortKey, at }));
        }
        plan.edits.push(edit(row, forward, undo, { priority, sortKey }));
        return;
      }
      case "assignee": {
        const source = valueOf(from);
        const target = valueOf(to);
        const forward: Action[] = [];
        const undo: Action[] = [];
        if (source !== "none") {
          forward.push(
            actions.removeAssignee({ ...assigneeInput(source), at }),
          );
          undo.unshift(actions.addAssignee({ ...assigneeInput(source), at }));
        }
        if (target !== "none") {
          forward.push(actions.addAssignee({ ...assigneeInput(target), at }));
          undo.unshift(
            actions.removeAssignee({ ...assigneeInput(target), at }),
          );
        }
        const kept = row.assignees.filter(
          (a) => (a.address ?? `gh:${a.githubLogin}`) !== source,
        );
        const added =
          target === "none"
            ? []
            : [
                target.startsWith("gh:")
                  ? { githubLogin: target.slice(3) }
                  : { address: target },
              ];
        plan.edits.push(
          edit(row, forward, undo, { assignees: [...kept, ...added] }),
        );
        return;
      }
      case "cycle": {
        const cycleId = valueOf(to) === "none" ? null : valueOf(to);
        if (cycleId && !inProject(row, cycleId, data)) {
          plan.skipped.push({ row, reason: { kind: "otherProjectCycle" } });
          return;
        }
        plan.edits.push(
          edit(
            row,
            [actions.setCycle({ cycleId, at })],
            [actions.setCycle({ cycleId: row.cycleId ?? null, at })],
            { cycleId },
          ),
        );
        return;
      }
      case "initiative": {
        const initiativeId = valueOf(to) === "none" ? null : valueOf(to);
        plan.edits.push(
          edit(
            row,
            [actions.setInitiative({ initiativeId, at })],
            [
              actions.setInitiative({
                initiativeId: row.initiativeId ?? null,
                at,
              }),
            ],
            { initiativeId },
          ),
        );
        return;
      }
      default:
        plan.skipped.push({ row, reason: { kind: "notDroppable" } });
    }
  });
  return plan;
}

function statusesNamed(value: string, data: ViewsWorkspace) {
  for (const project of data.projects)
    for (const status of project.statuses)
      if (status.id === value || mergeKey(status) === value) return status.name;
  return value.includes(":") ? value.slice(value.indexOf(":") + 1) : value;
}

/** A reorder within one group (manual ordering): one SET_SORT_KEY per row. */
export function planReorder(
  rows: readonly TicketRow[],
  sortKeys: readonly string[],
): EditPlan {
  const at = now();
  return {
    edits: rows.map((row, i) =>
      edit(
        row,
        [actions.setSortKey({ sortKey: sortKeys[i], at })],
        [actions.setSortKey({ sortKey: row.sortKey, at })],
        { sortKey: sortKeys[i] },
      ),
    ),
    skipped: [],
  };
}

/** Bulk changes of 06 "Selection and bulk edit", one operation per ticket per change. */
export type BulkChange =
  | { kind: "status"; value: string }
  | { kind: "priority"; value: Priority }
  | { kind: "addAssignee"; value: string }
  | { kind: "removeAssignee"; value: string }
  | { kind: "addLabel"; value: string }
  | { kind: "removeLabel"; value: string }
  | { kind: "dueDate"; value: string | null }
  | { kind: "estimate"; value: number | null }
  | { kind: "dates"; startDate: string | null; dueDate: string | null }
  | { kind: "cycle"; value: string | null }
  | { kind: "initiative"; value: string | null }
  | { kind: "archive" }
  | { kind: "restore" }
  | { kind: "watch"; address: string }
  | { kind: "unwatch"; address: string };

/**
 * Plans a bulk change. Status and labels are chosen by id in project scope
 * and by merge key or `name:<lowercased name>` in workspace scope; tickets
 * whose project lacks the choice are skipped and listed.
 */
export function planBulk(
  rows: readonly TicketRow[],
  change: BulkChange,
  workspaceScope: boolean,
  data: ViewsWorkspace,
): EditPlan {
  const plan: EditPlan = { edits: [], skipped: [] };
  const at = now();
  for (const row of rows) {
    const project = projectById(data, row.projectId);
    switch (change.kind) {
      case "status": {
        const status = statusFor(row, change.value, workspaceScope, data);
        if (!status) {
          plan.skipped.push({
            row,
            reason: {
              kind: "missingStatus",
              project: project?.key ?? "",
              status: statusesNamed(change.value, data),
            },
          });
          break;
        }
        if (status.id === row.statusId) break;
        plan.edits.push(
          edit(
            row,
            [
              actions.setStatus({
                statusId: status.id,
                sortKey: row.sortKey,
                at,
              }),
            ],
            [
              actions.setStatus({
                statusId: row.statusId,
                sortKey: row.sortKey,
                at,
              }),
            ],
            { statusId: status.id, statusCategory: status.category },
          ),
        );
        break;
      }
      case "priority":
        if (row.priority === change.value) break;
        plan.edits.push(
          edit(
            row,
            [actions.setPriority({ priority: change.value, at })],
            [actions.setPriority({ priority: row.priority, at })],
            { priority: change.value },
          ),
        );
        break;
      case "addAssignee":
      case "removeAssignee": {
        const has = row.assignees.some(
          (a) => (a.address ?? `gh:${a.githubLogin}`) === change.value,
        );
        const adding = change.kind === "addAssignee";
        if (has === adding) break;
        const input = { ...assigneeInput(change.value), at };
        plan.edits.push(
          edit(
            row,
            [
              adding
                ? actions.addAssignee(input)
                : actions.removeAssignee(input),
            ],
            [
              adding
                ? actions.removeAssignee(input)
                : actions.addAssignee(input),
            ],
            {
              assignees: adding
                ? [...row.assignees, assigneeInput(change.value)]
                : row.assignees.filter(
                    (a) =>
                      (a.address ?? `gh:${a.githubLogin}`) !== change.value,
                  ),
            },
          ),
        );
        break;
      }
      case "addLabel":
      case "removeLabel": {
        const label = project?.labels.find((l) =>
          workspaceScope
            ? `name:${l.name.toLowerCase()}` === change.value
            : l.id === change.value,
        );
        if (!label) {
          if (change.kind === "addLabel")
            plan.skipped.push({
              row,
              reason: {
                kind: "missingLabel",
                project: project?.key ?? "",
                label: change.value.replace(/^name:/, ""),
              },
            });
          break;
        }
        const has = row.labelIds.includes(label.id);
        const adding = change.kind === "addLabel";
        if (has === adding) break;
        const input = { labelId: label.id, at };
        plan.edits.push(
          edit(
            row,
            [adding ? actions.addLabel(input) : actions.removeLabel(input)],
            [adding ? actions.removeLabel(input) : actions.addLabel(input)],
            {
              labelIds: adding
                ? [...row.labelIds, label.id]
                : row.labelIds.filter((id) => id !== label.id),
            },
          ),
        );
        break;
      }
      case "dueDate": {
        const startDate =
          change.value && row.startDate && row.startDate > change.value
            ? null
            : (row.startDate ?? null);
        plan.edits.push(
          edit(
            row,
            [actions.setDates({ startDate, dueDate: change.value, at })],
            [
              actions.setDates({
                startDate: row.startDate ?? null,
                dueDate: row.dueDate ?? null,
                at,
              }),
            ],
            { startDate, dueDate: change.value },
          ),
        );
        break;
      }
      case "estimate":
        plan.edits.push(
          edit(
            row,
            [actions.setEstimate({ estimate: change.value, at })],
            [actions.setEstimate({ estimate: row.estimate ?? null, at })],
            { estimate: change.value },
          ),
        );
        break;
      case "dates":
        plan.edits.push(
          edit(
            row,
            [
              actions.setDates({
                startDate: change.startDate,
                dueDate: change.dueDate,
                at,
              }),
            ],
            [
              actions.setDates({
                startDate: row.startDate ?? null,
                dueDate: row.dueDate ?? null,
                at,
              }),
            ],
            { startDate: change.startDate, dueDate: change.dueDate },
          ),
        );
        break;
      case "cycle":
        if ((row.cycleId ?? null) === change.value) break;
        if (change.value && !inProject(row, change.value, data)) {
          plan.skipped.push({ row, reason: { kind: "otherProjectCycle" } });
          break;
        }
        plan.edits.push(
          edit(
            row,
            [actions.setCycle({ cycleId: change.value, at })],
            [actions.setCycle({ cycleId: row.cycleId ?? null, at })],
            { cycleId: change.value },
          ),
        );
        break;
      case "initiative":
        if ((row.initiativeId ?? null) === change.value) break;
        plan.edits.push(
          edit(
            row,
            [actions.setInitiative({ initiativeId: change.value, at })],
            [
              actions.setInitiative({
                initiativeId: row.initiativeId ?? null,
                at,
              }),
            ],
            { initiativeId: change.value },
          ),
        );
        break;
      case "archive":
        if (row.archivedAt) break;
        plan.edits.push(
          edit(row, [actions.archive({ at })], [actions.restore({ at })], {
            archivedAt: at,
          }),
        );
        break;
      case "restore":
        if (!row.archivedAt) break;
        plan.edits.push(
          edit(row, [actions.restore({ at })], [actions.archive({ at })], {
            archivedAt: null,
          }),
        );
        break;
      case "watch":
        plan.edits.push(
          edit(
            row,
            [actions.watch({ address: change.address, at })],
            [actions.unwatch({ address: change.address, at })],
            {},
          ),
        );
        break;
      case "unwatch":
        plan.edits.push(
          edit(
            row,
            [actions.unwatch({ address: change.address, at })],
            [actions.watch({ address: change.address, at })],
            {},
          ),
        );
        break;
    }
  }
  return plan;
}

/** Plans over the same tickets as one: each ticket's actions in order, one undo unit (06 "Undo unit"). */
export function mergePlans(plans: readonly EditPlan[]): EditPlan {
  const byTicket = new Map<string, TicketEdit>();
  const skipped: Skipped[] = [];
  for (const plan of plans) {
    skipped.push(...plan.skipped);
    for (const e of plan.edits) {
      const current = byTicket.get(e.ticketId);
      byTicket.set(
        e.ticketId,
        current
          ? {
              ...current,
              actions: [...current.actions, ...e.actions],
              undo: [...e.undo, ...current.undo],
              patch: { ...current.patch, ...e.patch },
            }
          : e,
      );
    }
  }
  const skippedIds = new Set(skipped.map((s) => s.row.id));
  return {
    edits: [...byTicket.values()].filter((e) => !skippedIds.has(e.ticketId)),
    skipped: skipped.filter(
      (s, i) => skipped.findIndex((o) => o.row.id === s.row.id) === i,
    ),
  };
}
