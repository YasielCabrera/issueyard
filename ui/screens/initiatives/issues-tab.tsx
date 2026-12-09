import { useEffect, useMemo, useState } from "react";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { defaultDisplay } from "../views/model/display.js";
import {
  EMPTY_FILTER_SET,
  newConditionId,
  type FilterSet,
} from "../views/model/filters.js";
import { fixedBase } from "../views/model/view-state.js";
import { ViewScreen, type FixedView } from "../views/view-screen.js";
import { useInitiativesApi } from "./api.js";

/**
 * The Issues tab (09 "Initiative detail"): the workspace work view with the
 * filter `initiative = this` locked, grouped by project, in any layout.
 */
export function InitiativeIssues(props: { initiativeId: string }) {
  const workspace = useOptionalWorkspace();
  const api = useInitiativesApi();
  const workspaceId = workspace?.workspace.header.id;
  const [projectId, setProjectId] = useState<string>();
  // New issue starts in the initiative's first linked project (09 "Initiative detail").
  useEffect(() => {
    if (!api || !workspaceId) return;
    let live = true;
    void api
      .detail(workspaceId, props.initiativeId)
      .then((detail) => {
        if (!live) return;
        setProjectId(
          detail?.initiative.projectIds.find((id) =>
            workspace?.projects.some(
              (p) => p.header.id === id && p.state.global.archivedAt == null,
            ),
          ),
        );
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, workspaceId, props.initiativeId, workspace?.projects]);
  const fixed = useMemo<FixedView[]>(() => {
    const lock: FilterSet = {
      ...EMPTY_FILTER_SET,
      conditions: [
        {
          id: newConditionId(),
          field: "initiative",
          op: "is",
          values: [props.initiativeId],
        },
      ],
    };
    const base = fixedBase("board");
    const display = defaultDisplay();
    return [
      {
        id: `initiative-${props.initiativeId}`,
        label: t("initiatives.issues.tab"),
        base: {
          ...base,
          layout: "table",
          display: {
            ...display,
            board: { ...display.board, group: "project" },
            table: { ...display.table, group: "project" },
          },
        },
        fixedFilters: [lock],
      },
    ];
  }, [props.initiativeId]);
  return (
    <div className="h-[calc(100vh-14rem)] min-h-96" data-tab="issues">
      <ViewScreen
        scope={{ kind: "workspace" }}
        tabScope={{ kind: "workspace" }}
        fixed={fixed}
        activeFixed={fixed[0].id}
        onSelectFixed={() => undefined}
        savedViewId={null}
        onOpenView={() => undefined}
        savedTabs={false}
        newIssueProjectId={projectId}
      />
    </div>
  );
}
