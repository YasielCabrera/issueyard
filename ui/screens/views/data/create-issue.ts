// Creating an issue from a view: the prefill of 05 "Prefill" from the view's
// filters and the clicked group, for the new-issue dialog and for the
// table's quick-add row, which also puts the issue at the top of its status
// column (06 "Top of a column") and shows an overlay row until the index has
// it.
import { Issue } from "document-models/issue";
import { useCallback } from "react";
import { at, newId } from "../../../lib/dispatch.js";
import { type Priority, type IssueRow } from "../../../lib/index-api.js";
import { useIndexApi } from "../../../lib/use-index-api.js";
import { projectDrive } from "../../../lib/workspace.js";
import { useOptionalWorkspace } from "../../../lib/workspace-context.js";
import { useLinkInitiativeProject } from "../../initiatives/new-issue-pill.js";
import type { NewIssuePrefill } from "../../issue/new-issue-dialog.js";
import { useIssueWriter } from "../../issue/writer.js";
import { useViewsWorkspace } from "./use-workspace.js";
import type { GroupBy } from "../model/display.js";
import type { FilterSet } from "../model/filters.js";
import { isEffective } from "../model/filters.js";
import { keyBetween } from "../model/sort-keys.js";
import {
  mergeKey,
  type ProjectInfo,
  type ViewsWorkspace,
} from "../model/workspace.js";
import { useView, type ViewApi } from "../view-context.js";

export type Prefill = {
  projectId?: string;
  statusId?: string;
  priority?: Priority;
  assignees: string[];
  labelIds: string[];
  cycleId?: string;
  initiativeId?: string;
};

const valueOf = (key: string) => key.slice(key.indexOf(":") + 1);

/**
 * 05 "Prefill" steps 1 to 3: project defaults, then the view's `all` filter
 * sets (an `is` condition with one value for status and priority, every
 * value for assignees and labels), then the clicked group.
 */
export function prefillFor(options: {
  project: ProjectInfo;
  filterSets: readonly FilterSet[];
  group: { field: GroupBy; key: string } | null;
  subGroup: { field: GroupBy; key: string } | null;
  viewer: string | undefined;
  workspaceScope: boolean;
}): Prefill {
  const { project } = options;
  const statusBy = (value: string) =>
    project.statuses.find((s) =>
      options.workspaceScope ? mergeKey(s) === value : s.id === value,
    );
  const prefill: Prefill = {
    statusId: project.statuses.find(
      (s) => s.category === "UNSTARTED" && s.isDefault,
    )?.id,
    priority: "NONE",
    assignees: [],
    labelIds: [],
  };
  for (const set of options.filterSets) {
    if (set.match !== "all") continue;
    for (const c of set.conditions) {
      if (c.op !== "is" || !isEffective(c)) continue;
      const values = c.values as unknown[];
      if (
        c.field === "status" &&
        values.length === 1 &&
        typeof values[0] === "string"
      ) {
        const status = statusBy(values[0]);
        if (status) prefill.statusId = status.id;
      } else if (c.field === "priority" && values.length === 1) {
        prefill.priority = values[0] as Priority;
      } else if (
        (c.field === "cycle" || c.field === "initiative") &&
        values.length === 1 &&
        typeof values[0] === "string" &&
        !values[0].startsWith("status:")
      ) {
        if (c.field === "cycle") prefill.cycleId = values[0];
        else prefill.initiativeId = values[0];
      } else if (c.field === "assignee") {
        for (const v of values)
          if (typeof v === "string")
            prefill.assignees.push(
              v === "me" && options.viewer ? options.viewer : v,
            );
      } else if (c.field === "labels") {
        for (const v of values) {
          if (typeof v !== "string") continue;
          const label = project.labels.find((l) =>
            v.startsWith("name:")
              ? `name:${l.name.toLowerCase()}` === v
              : l.id === v,
          );
          if (label) prefill.labelIds.push(label.id);
        }
      }
    }
  }
  for (const group of [options.group, options.subGroup]) {
    if (!group || group.key === "all") continue;
    const value = valueOf(group.key);
    if (group.field === "status") {
      const status = statusBy(value);
      if (status) prefill.statusId = status.id;
    } else if (group.field === "priority") prefill.priority = value as Priority;
    else if (group.field === "cycle" && value !== "none")
      prefill.cycleId = value;
    else if (group.field === "initiative" && value !== "none")
      prefill.initiativeId = value;
    else if (group.field === "assignee" && value !== "none")
      prefill.assignees = [value];
  }
  // A cycle belongs to one project, so another project's is no default (09).
  if (prefill.cycleId && !project.cycles.some((c) => c.id === prefill.cycleId))
    prefill.cycleId = undefined;
  prefill.assignees = [
    ...new Set(prefill.assignees.filter((a) => a !== "none" && a !== "null")),
  ];
  prefill.labelIds = [...new Set(prefill.labelIds)];
  return prefill;
}

/** The project a new issue in this view goes to. */
export function targetProject(
  data: ViewsWorkspace,
  scopeProjectId: string | null,
  groups: { field: GroupBy; key: string }[],
  defaultProjectId?: string,
): ProjectInfo | undefined {
  const byGroup = groups.find((g) => g.field === "project");
  const id =
    scopeProjectId ??
    (byGroup ? valueOf(byGroup.key) : undefined) ??
    defaultProjectId;
  return (
    data.projects.find((p) => p.id === id) ??
    data.projects.find((p) => !p.archived)
  );
}

/** The groups a `+` or a quick-add row was in, with their fields. */
function clickedGroups(
  view: Pick<ViewApi, "display" | "layout">,
  groupKey: string | null,
  subGroupKey: string | null,
) {
  const layout = view.display[view.layout];
  return [
    ...(groupKey ? [{ field: layout.group, key: groupKey }] : []),
    ...(subGroupKey ? [{ field: layout.subGroup, key: subGroupKey }] : []),
  ];
}

/**
 * The new-issue dialog's prefill in this view (05 "Prefill" steps 2 and 3):
 * the target project, then its filters and the clicked group.
 */
export function dialogPrefill(
  view: Pick<
    ViewApi,
    "display" | "layout" | "scope" | "filterSets" | "newIssueProject"
  >,
  data: ViewsWorkspace,
  groupKey: string | null,
): NewIssuePrefill {
  // A calendar day's `+` names the day instead of a group: `dueDate:2026-12-24`.
  const day = /^(startDate|dueDate):(\d{4}-\d{2}-\d{2})$/.exec(groupKey ?? "");
  const groups = clickedGroups(view, day ? null : groupKey, null);
  const project = targetProject(
    data,
    view.scope.kind === "project" ? view.scope.projectId : null,
    groups,
    view.newIssueProject,
  );
  if (!project) return {};
  const prefill = prefillFor({
    project,
    filterSets: view.filterSets,
    group: groups[0] ?? null,
    subGroup: null,
    viewer: data.viewer,
    workspaceScope: view.scope.kind === "workspace",
  });
  return {
    projectId: project.id,
    statusId: prefill.statusId,
    priority: prefill.priority,
    // The dialog's assignee picker holds members' addresses.
    assignees: prefill.assignees.filter((a) => !a.startsWith("gh:")),
    labelIds: prefill.labelIds,
    cycleId: prefill.cycleId,
    initiativeId: prefill.initiativeId,
    ...(day && { [day[1]]: day[2] }),
  };
}

/**
 * The table's quick-add row: an issue with the prefill of its group at the
 * top of its status column, written like the dialog's (born with the issue
 * policy, in the project's folder), shown as an overlay row until the index
 * has it.
 */
export function useCreateIssue() {
  const view = useView();
  const data = useViewsWorkspace();
  const workspace = useOptionalWorkspace();
  const writer = useIssueWriter();
  const index = useIndexApi();
  const linkInitiative = useLinkInitiativeProject();
  return useCallback(
    async (input: {
      title: string;
      groupKey: string;
      subGroupKey: string | null;
    }) => {
      if (!data || !workspace || !writer) return;
      const groups = clickedGroups(view, input.groupKey, input.subGroupKey);
      const project = targetProject(
        data,
        view.scope.kind === "project" ? view.scope.projectId : null,
        groups,
        view.newIssueProject,
      );
      if (!project) return;
      const prefill = prefillFor({
        project,
        filterSets: view.filterSets,
        group: groups[0] ?? null,
        subGroup: groups[1] ?? null,
        viewer: data.viewer,
        workspaceScope: view.scope.kind === "workspace",
      });
      const statusId = prefill.statusId ?? project.statuses[0].id;
      const first = index
        ? await index
            .firstSortKey({
              workspaceId: data.workspaceId,
              projectId: project.id,
              statusId,
            })
            .catch(() => null)
        : null;
      const sortKey = keyBetween(null, first);
      const now = at();
      const id = await writer.newIssueId();
      const assignees = prefill.assignees.map((a) =>
        a.startsWith("gh:") ? { githubLogin: a.slice(3) } : { address: a },
      );
      const target = workspace.projects.find((p) => p.header.id === project.id);
      if (!target) throw new Error("The project is no longer available.");
      await writer.createIssue({
        id,
        driveId: projectDrive(
          data.driveId,
          workspace.workspace.state.global,
          target,
        ),
        folderId: workspace.folders.get(project.id)?.issues,
        name: input.title,
        workspace: workspace.workspace.state.global,
        actions: [
          Issue.actions.initIssue({
            projectId: project.id,
            title: input.title,
            description: "",
            revisionId: newId(),
            statusId,
            sortKey,
            priority: prefill.priority ?? "NONE",
            source: "NATIVE",
            assignees,
            labelIds: prefill.labelIds,
            cycleId: prefill.cycleId ?? null,
            initiativeId: prefill.initiativeId ?? null,
            at: now,
          }),
        ],
      });
      if (prefill.initiativeId && project.features.initiatives)
        void linkInitiative(prefill.initiativeId, project.id);
      const status = project.statuses.find((s) => s.id === statusId)!;
      const row: IssueRow = {
        id,
        projectId: project.id,
        number: null,
        key: null,
        title: input.title,
        statusId,
        statusCategory: status.category,
        priority: prefill.priority ?? "NONE",
        sortKey,
        assignees,
        agentId: null,
        labelIds: prefill.labelIds,
        parentChain: [],
        childCount: 0,
        childDoneCount: 0,
        relationCount: 0,
        blocked: false,
        source: "NATIVE",
        hasConflict: false,
        prStates: [],
        planCount: 0,
        readyPlanCount: 0,
        openPlanCommentCount: 0,
        commentCount: 0,
        createdAt: now,
        createdBy: data.viewer ?? null,
        createdByKind: "HUMAN",
        updatedAt: now,
        headOperationIndex: -1,
      };
      view.list.overlay([{ row, operations: 1 }]);
      return id;
    },
    [view, data, workspace, writer, index, linkInitiative],
  );
}
