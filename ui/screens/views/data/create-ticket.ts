// Creating a ticket from a view (the table's quick-add row): the prefill of
// 05 "Prefill" from the view's filters and the clicked group, a sort key at
// the top of its status column (06 "Top of a column"), and an overlay row
// until the index has one.
import { addDocument, useReactorClient } from "@powerhousedao/reactor-browser";
import { generateId } from "document-model";
import { useCallback } from "react";
import { TicketV1 } from "../../../../document-models/index.js";
import {
  useIndexClient,
  type Priority,
  type TicketRow,
} from "../../../lib/index-client.js";
import { useWorkspace } from "../../../lib/workspace-root.js";
import type { GroupBy } from "../model/display.js";
import type { FilterSet } from "../model/filters.js";
import { isEffective } from "../model/filters.js";
import { keyBetween } from "../model/sort-keys.js";
import {
  mergeKey,
  type ProjectInfo,
  type WorkspaceData,
} from "../model/workspace.js";
import { useView } from "../view-context.js";

export type Prefill = {
  projectId?: string;
  statusId?: string;
  priority?: Priority;
  assignees: string[];
  labelIds: string[];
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
    else if (group.field === "assignee" && value !== "none")
      prefill.assignees = [value];
  }
  prefill.assignees = [
    ...new Set(prefill.assignees.filter((a) => a !== "none" && a !== "null")),
  ];
  prefill.labelIds = [...new Set(prefill.labelIds)];
  return prefill;
}

/** The project a new ticket in this view goes to. */
export function targetProject(
  data: WorkspaceData,
  scopeProjectId: string | null,
  groups: { field: GroupBy; key: string }[],
): ProjectInfo | undefined {
  const byGroup = groups.find((g) => g.field === "project");
  const id = scopeProjectId ?? (byGroup ? valueOf(byGroup.key) : undefined);
  return (
    data.projects.find((p) => p.id === id) ??
    data.projects.find((p) => !p.archived)
  );
}

export function useCreateTicket() {
  const view = useView();
  const data = useWorkspace();
  const client = useReactorClient();
  const index = useIndexClient();
  return useCallback(
    async (input: {
      title: string;
      groupKey: string;
      subGroupKey: string | null;
    }) => {
      if (!data || !client) return;
      const layout = view.display[view.layout];
      const groups = [
        { field: layout.group, key: input.groupKey },
        ...(input.subGroupKey
          ? [{ field: layout.subGroup, key: input.subGroupKey }]
          : []),
      ];
      const project = targetProject(
        data,
        view.scope.kind === "project" ? view.scope.projectId : null,
        groups,
      );
      if (!project) return;
      const prefill = prefillFor({
        project,
        filterSets: view.filterSets,
        group: groups[0],
        subGroup: groups[1] ?? null,
        viewer: data.viewer,
        workspaceScope: view.scope.kind === "workspace",
      });
      const statusId = prefill.statusId ?? project.statuses[0].id;
      const first = index
        ? await index
            .firstSortKey(data.workspaceId, project.id, statusId)
            .catch(() => null)
        : null;
      const sortKey = keyBetween(null, first);
      const at = new Date().toISOString();
      const created = await addDocument(
        data.driveId,
        input.title,
        TicketV1.documentModel.global.id,
      );
      const handle = await client.write.execute(created.id, "main", [
        TicketV1.actions.initTicket({
          projectId: project.id,
          title: input.title,
          description: "",
          revisionId: generateId(),
          statusId,
          sortKey,
          priority: prefill.priority ?? "NONE",
          source: "NATIVE",
          assignees: prefill.assignees.map((a) =>
            a.startsWith("gh:") ? { githubLogin: a.slice(3) } : { address: a },
          ),
          labelIds: prefill.labelIds,
          at,
        }),
      ]);
      await handle.written;
      const status = project.statuses.find((s) => s.id === statusId)!;
      const row: TicketRow = {
        id: created.id,
        projectId: project.id,
        number: null,
        key: null,
        title: input.title,
        statusId,
        statusCategory: status.category,
        priority: prefill.priority ?? "NONE",
        sortKey,
        assignees: prefill.assignees.map((a) =>
          a.startsWith("gh:") ? { githubLogin: a.slice(3) } : { address: a },
        ),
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
        createdAt: at,
        createdBy: data.viewer ?? null,
        createdByKind: "HUMAN",
        updatedAt: at,
        headOperationIndex: -1,
      };
      view.list.overlay([{ row, operations: 1 }]);
      return created.id;
    },
    [data, client, index, view],
  );
}
