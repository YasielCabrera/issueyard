import { useDispatch } from "../../lib/reactor.js";
import { Link, useNavigate } from "@tanstack/react-router";
import { generateId } from "document-model";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/ui/tooltip.js";
import {
  usePreferenceQueue,
  usePreferenceState,
  useSetPreference,
} from "../../lib/account.js";
import {
  atLeast,
  type ProjectAction,
  type ProjectDocument,
  type Role,
} from "../../lib/workspace.js";
import { useProject, useWorkspace } from "../../lib/workspace-context.js";
import { EmptyState } from "../../shell/empty-state.js";
import { formatRange, t } from "../../strings/index.js";
import { cycleLength } from "../../../packages/planning/src/index.js";
import { CycleActions, cycleWrites, useTransfer } from "./actions.js";
import {
  useCyclesApi,
  type CyclePage,
  type CycleRow,
  type CyclesApi,
} from "./api.js";
import { CycleDialog } from "./cycle-dialog.js";
import { percent, utcDay } from "./model.js";
import { CycleTimeline } from "./timeline.js";
import { useCycleChanges } from "./use-cycle-changes.js";

export type CyclesLayout = "table" | "timeline";

const EMPTY: CyclePage = {
  rows: [],
  endCursor: null,
  hasMore: false,
  totalCount: 0,
};

export function CyclesRoute() {
  const project = useProject();
  const workspace = useWorkspace();
  const [, dispatch] = useDispatch(project);
  const api = useCyclesApi(workspace.workspace.header.id);
  const account = usePreferenceState();
  const write = useSetPreference();
  const queue = usePreferenceQueue();
  const stored =
    account.status === "ready"
      ? (
          account.preferences["cycles.layout"] as
            | Record<string, CyclesLayout>
            | undefined
        )?.[project.header.id]
      : undefined;
  const [local, setLocal] = useState<CyclesLayout>();
  const layout = local ?? stored ?? "table";
  return (
    <CyclesPage
      project={project}
      workspaceSlug={workspace.slug}
      workspaceId={workspace.workspace.header.id}
      role={workspace.role}
      dispatch={dispatch}
      api={api}
      layout={layout}
      onLayout={(next) => {
        setLocal(next);
        queue(`cycles.layout:${project.header.id}`, () =>
          write({
            key: "cycles.layout",
            scope: project.header.id,
            value: next,
          }),
        );
      }}
    />
  );
}

/** Project → Cycles: the Table and Timeline layouts (09 "Cycles list"). */
export function CyclesPage(props: {
  project: ProjectDocument;
  workspaceSlug: string;
  workspaceId?: string;
  role: Role | null;
  dispatch: (
    action: ProjectAction | ProjectAction[],
    onErrors?: (errors: Error[]) => void,
    onSuccess?: (document: unknown, outcome: { rejected: Error[] }) => void,
  ) => void;
  api: CyclesApi | undefined;
  layout: CyclesLayout;
  onLayout: (layout: CyclesLayout) => void;
  today?: string;
}) {
  const { project, api } = props;
  const today = props.today ?? utcDay(new Date());
  const state = project.state.global;
  const canEdit = atLeast(props.role, "member");
  const [planned, setPlanned] = useState<CyclePage>(EMPTY);
  const [completed, setCompleted] = useState<CyclePage>(EMPTY);
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [version, setVersion] = useState(0);
  const signature = JSON.stringify(state.cycles);
  const projectId = project.header.id;
  const navigate = useNavigate();

  useEffect(() => {
    if (!api || !state.features.cycles) return;
    let live = true;
    Promise.all([
      api.cycles(projectId, "PLANNED"),
      api.cycles(projectId, "COMPLETED"),
    ])
      .then(([next, done]) => {
        if (!live) return;
        setFailed(false);
        setPlanned(next);
        setCompleted(done);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [api, projectId, state.features.cycles, signature, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useCycleChanges(props.workspaceId, reload);

  const more = useCallback(async () => {
    if (!api || !completed.endCursor) return;
    const page = await api.cycles(projectId, "COMPLETED", completed.endCursor);
    setCompleted({ ...page, rows: [...completed.rows, ...page.rows] });
  }, [api, projectId, completed]);

  const writes = cycleWrites(props.dispatch);
  const transfer = useTransfer({ project, today, api, onChanged: reload });

  if (!state.features.cycles)
    return (
      <EmptyState
        art="cycles"
        title={t("cycles.off.title")}
        description={t("cycles.off.description")}
        action={
          atLeast(props.role, "admin") ? (
            <Button asChild variant="outline">
              <Link
                to="/$workspace/$projectKey/settings/features"
                params={{
                  workspace: props.workspaceSlug,
                  projectKey: state.key,
                }}
              >
                {t("cycles.off.settings")}
              </Link>
            </Button>
          ) : undefined
        }
      />
    );

  const active = planned.rows.filter((r) => r.state === "ACTIVE");
  const upcoming = planned.rows.filter((r) => r.state === "UPCOMING");
  const none = planned.rows.length + completed.totalCount === 0;
  const newButton = canEdit ? (
    <Button onClick={() => setCreating(true)}>
      <Plus /> {t("cycles.new")}
    </Button>
  ) : undefined;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <h1 className="text-sm font-medium">{t("cycles.title")}</h1>
        <div role="tablist" className="ml-4 flex gap-1">
          {(["table", "timeline"] as const).map((layout) => (
            <Button
              key={layout}
              role="tab"
              aria-selected={props.layout === layout}
              variant={props.layout === layout ? "secondary" : "ghost"}
              size="sm"
              onClick={() => props.onLayout(layout)}
            >
              {t(`cycles.layout.${layout}`)}
            </Button>
          ))}
        </div>
        <div className="ml-auto">{newButton}</div>
      </div>
      {failed ? (
        <p role="alert" className="p-4 text-sm text-destructive">
          {t("cycles.loadFailed")}
        </p>
      ) : none ? (
        <EmptyState
          art="cycles"
          title={t("cycles.empty.title")}
          description={t("cycles.empty.description")}
          action={newButton}
        />
      ) : props.layout === "timeline" ? (
        <CycleTimeline
          rows={[...planned.rows, ...completed.rows.slice(0, 3)]}
          today={today}
          canEdit={canEdit}
          onMove={(id, dates) => writes.update(id, dates)}
          onOpen={(cycleId) =>
            void navigate({
              to: "/$workspace/$projectKey/cycles/$cycleId",
              params: {
                workspace: props.workspaceSlug,
                projectKey: state.key,
                cycleId,
              },
            })
          }
        />
      ) : (
        <div className="overflow-auto">
          <CycleGroup
            label={t("cycles.group.active")}
            rows={active}
            {...props}
            today={today}
            canEdit={canEdit}
            onChanged={reload}
            onTransfer={transfer.open}
          />
          <CycleGroup
            label={t("cycles.group.upcoming")}
            rows={upcoming}
            {...props}
            today={today}
            canEdit={canEdit}
            onChanged={reload}
            onTransfer={transfer.open}
          />
          <CycleGroup
            label={t("cycles.group.completed", { count: completed.totalCount })}
            rows={completed.rows}
            always
            {...props}
            today={today}
            canEdit={canEdit}
            onChanged={reload}
            onTransfer={transfer.open}
          />
          {completed.hasMore ? (
            <Button variant="ghost" onClick={() => void more()}>
              {t("cycles.loadMore")}
            </Button>
          ) : null}
        </div>
      )}
      {transfer.node}
      {creating ? (
        <CycleDialog
          cycles={state.cycles}
          today={today}
          onClose={() => setCreating(false)}
          onSubmit={(input) => writes.add(generateId(), input)}
        />
      ) : null}
    </div>
  );
}

function CycleGroup(props: {
  label: string;
  rows: CycleRow[];
  project: ProjectDocument;
  workspaceSlug: string;
  dispatch: Parameters<typeof cycleWrites>[0];
  api: CyclesApi | undefined;
  today: string;
  canEdit: boolean;
  always?: boolean;
  onChanged: () => void;
  onTransfer: (row: CycleRow) => void;
}) {
  if (props.rows.length === 0 && !props.always) return null;
  return (
    <section aria-label={props.label}>
      <h2 className="bg-muted/40 px-4 py-1.5 text-xs font-medium text-muted-foreground">
        {props.label}
      </h2>
      {props.rows.map((row) => {
        const length = cycleLength(row.startDate, row.endDate);
        const goal = props.project.state.global.cycles.find(
          (c) => c.id === row.id,
        )?.goal;
        const share = percent(row.progress);
        return (
          <div
            key={row.id}
            data-testid={`cycle-row-${row.id}`}
            className="flex items-center gap-4 border-b px-4 py-2 text-sm"
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  to="/$workspace/$projectKey/cycles/$cycleId"
                  params={{
                    workspace: props.workspaceSlug,
                    projectKey: props.project.state.global.key,
                    cycleId: row.id,
                  }}
                  className="min-w-0 flex-1 truncate font-medium hover:underline"
                >
                  {row.name}
                </Link>
              </TooltipTrigger>
              {goal ? <TooltipContent>{goal}</TooltipContent> : null}
            </Tooltip>
            <span className="w-40 text-muted-foreground">
              {formatRange(row.startDate, row.endDate)}
            </span>
            <span className="w-20 text-muted-foreground">
              {t(`cycles.length.${length.unit}`, { count: length.count })}
            </span>
            <span
              className="w-16 text-muted-foreground"
              data-testid={`cycle-issues-${row.id}`}
            >
              {row.progress.total}
            </span>
            <span className="flex w-32 items-center gap-2 tabular-nums">
              <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                <span
                  data-testid={`cycle-progress-${row.id}`}
                  className="block h-full bg-foreground/60"
                  style={{ width: `${share}%` }}
                />
              </span>
              {t("cycles.progress", { percent: share })}
            </span>
            {props.canEdit ? (
              <CycleActions
                project={props.project}
                dispatch={props.dispatch}
                row={row}
                today={props.today}
                api={props.api}
                onChanged={props.onChanged}
                onTransfer={props.onTransfer}
              />
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
