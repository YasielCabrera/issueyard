import { useDispatch } from "@powerhousedao/reactor-browser";
import { useNavigate } from "@tanstack/react-router";
import { CalendarRange } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../../components/ui/button.js";
import { Badge } from "../../components/ui/badge.js";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../../components/ui/tabs.js";
import {
  atLeast,
  type ProjectAction,
  type ProjectDocument,
  type Role,
} from "../../lib/workspace.js";
import { useProject, useWorkspace } from "../../lib/workspace-context.js";
import {
  EMPTY_FILTER_SET,
  type FilterSet,
} from "../../../packages/filters/src/schema.js";
import { cycleLength } from "../../../packages/planning/src/index.js";
import { formatDate, formatRange, t } from "../../strings/index.js";
import { EmptyState } from "../../shell/empty-state.js";
import { BurnupChart } from "../dashboards/burnup-chart.js";
import {
  memberName,
  membersOf,
  type MemberInfo,
} from "../views/model/workspace.js";
import { fixedBase } from "../views/model/view-state.js";
import { ViewScreen, type FixedView } from "../views/view-screen.js";
import { CycleActions, useTransfer } from "./actions.js";
import {
  useCyclesApi,
  type AssigneeProgress,
  type CycleDetail as Detail,
  type CyclesApi,
} from "./api.js";
import { dayDiff, percent, stateIn, utcDay } from "./model.js";
import { useCycleChanges } from "./use-cycle-changes.js";

export type CycleTab = "tickets" | "progress";

/** `?tab=` of the cycle route: the two tabs, and anything else reads as the default. */
export function parseCycleSearch(search: Record<string, unknown>): {
  tab?: CycleTab;
} {
  return {
    tab:
      search.tab === "progress" || search.tab === "tickets"
        ? search.tab
        : undefined,
  };
}

export function CycleDetailRoute(props: {
  cycleId: string;
  tab: CycleTab;
  onTab: (tab: CycleTab) => void;
}) {
  const project = useProject();
  const workspace = useWorkspace();
  const [, dispatch] = useDispatch(project);
  const navigate = useNavigate();
  return (
    <CycleDetail
      project={project}
      workspaceId={workspace.workspace.header.id}
      members={membersOf(workspace.workspace.state.global)}
      role={workspace.role}
      dispatch={dispatch}
      api={useCyclesApi(workspace.workspace.header.id)}
      {...props}
      tickets={(id) => (
        <CycleTickets projectId={project.header.id} cycleId={id} />
      )}
      onDeleted={() =>
        void navigate({
          to: "/$workspace/$projectKey/cycles",
          params: {
            workspace: workspace.slug,
            projectKey: project.state.global.key,
          },
        })
      }
    />
  );
}

/** One cycle: header, a Tickets tab with its locked filter and a Progress tab (09 "Cycle detail"). */
export function CycleDetail(props: {
  project: ProjectDocument;
  workspaceId: string;
  members?: readonly MemberInfo[];
  role: Role | null;
  dispatch: (
    action: ProjectAction | ProjectAction[],
    onErrors?: (errors: Error[]) => void,
    onSuccess?: (document: unknown, outcome: { rejected: Error[] }) => void,
  ) => void;
  api: CyclesApi | undefined;
  cycleId: string;
  tab: CycleTab;
  onTab: (tab: CycleTab) => void;
  onDeleted?: () => void;
  today?: string;
  /** The Tickets tab; the real route embeds the project work view. */
  tickets?: (cycleId: string) => React.ReactNode;
}) {
  const { project, api, cycleId } = props;
  const today = props.today ?? utcDay(new Date());
  const projectId = project.header.id;
  const doc = project.state.global.cycles.find((c) => c.id === cycleId);
  const [detail, setDetail] = useState<Detail | null | undefined>();
  const [assignees, setAssignees] = useState<AssigneeProgress[]>([]);
  const [version, setVersion] = useState(0);
  const signature = JSON.stringify(project.state.global.cycles);
  const transfer = useTransfer({
    project,
    today,
    api,
    onChanged: () => setVersion((v) => v + 1),
  });
  const [measure, setMeasure] = useState<"COUNT" | "POINTS">("COUNT");

  useEffect(() => {
    if (!api) return;
    let live = true;
    void api.cycle(projectId, cycleId).then((next) => live && setDetail(next));
    void api
      .cycleAssignees(projectId, cycleId)
      .then((rows) => live && setAssignees(rows));
    return () => {
      live = false;
    };
  }, [api, projectId, cycleId, signature, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useCycleChanges(props.workspaceId, reload);
  // A cycle created a moment ago may not be in the index yet; its change arrives on the feed.
  const behind = !!api && !!doc && detail === null;
  if (!project.state.global.features.cycles)
    return (
      <EmptyState
        icon={CalendarRange}
        title={t("cycles.off.title")}
        description={t("cycles.off.description")}
      />
    );
  if (behind) return null;
  if (!doc || detail === null)
    return (
      <p className="p-6 text-sm text-muted-foreground">
        {t("cycles.detail.notFound")}
      </p>
    );
  const state = stateIn(doc, today);
  const length = cycleLength(doc.startDate ?? "", doc.endDate ?? "");
  const row = detail?.cycle;
  const estimates = project.state.global.features.estimates;
  const points = estimates && measure === "POINTS";

  return (
    <div className="flex h-full flex-col">
      <header className="grid gap-1 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <h1 className="text-base font-medium">{doc.name}</h1>
          <Badge data-testid="cycle-state" variant="secondary">
            {t(`cycles.state.${state}`)}
          </Badge>
          {row && atLeast(props.role, "member") ? (
            <div className="ml-auto">
              <CycleActions
                project={project}
                dispatch={props.dispatch}
                row={row}
                today={today}
                api={api}
                onChanged={() => setVersion((v) => v + 1)}
                onTransfer={transfer.open}
                onDeleted={props.onDeleted}
              />
            </div>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {formatRange(doc.startDate ?? "", doc.endDate ?? "")} ·{" "}
          {t(`cycles.length.${length.unit}`, { count: length.count })}
          {" · "}
          {doc.completedAt
            ? t("cycles.finishedEarly", { date: formatDate(doc.completedAt) })
            : state === "ACTIVE"
              ? t("cycles.daysLeft", {
                  count: dayDiff(today, doc.endDate ?? today) + 1,
                })
              : null}
        </p>
        {doc.goal ? (
          <p className="text-sm text-muted-foreground">{doc.goal}</p>
        ) : null}
        {row ? (
          <p className="text-sm">
            {t("cycles.progress.detail", {
              percent: percent(row.progress),
              completed: row.progress.completed,
              total: row.progress.total - row.progress.canceled,
            })}
            {estimates && row.progress.totalPoints > 0
              ? ` · ${t("cycles.progress.points", {
                  completed: row.progress.completedPoints,
                  total: row.progress.totalPoints - row.progress.canceledPoints,
                })}`
              : ""}
          </p>
        ) : null}
      </header>
      <Tabs
        value={props.tab}
        onValueChange={(value) => props.onTab(value as CycleTab)}
        className="min-h-0 flex-1"
      >
        <TabsList className="mx-4 mt-2">
          <TabsTrigger value="tickets">
            {t("cycles.detail.tickets")}
          </TabsTrigger>
          <TabsTrigger value="progress">
            {t("cycles.detail.progress")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="tickets" className="min-h-0 flex-1">
          {props.tickets?.(cycleId)}
        </TabsContent>
        <TabsContent value="progress" className="grid gap-6 overflow-auto p-4">
          {estimates ? (
            <div
              role="group"
              aria-label={t("cycles.measure.label")}
              className="flex gap-1"
            >
              {(["COUNT", "POINTS"] as const).map((value) => (
                <Button
                  key={value}
                  size="sm"
                  variant={measure === value ? "secondary" : "ghost"}
                  aria-pressed={measure === value}
                  onClick={() => setMeasure(value)}
                >
                  {t(`cycles.measure.${value}`)}
                </Button>
              ))}
            </div>
          ) : null}
          <BurnupChart
            workspaceId={props.workspaceId}
            projectId={projectId}
            source={{ kind: "CYCLE", cycleId }}
            measure={points ? "POINTS" : "COUNT"}
          />
          {detail ? <ScopeNumbers detail={detail} points={points} /> : null}
          <section aria-label={t("cycles.assignees.title")}>
            <h2 className="mb-2 text-sm font-medium">
              {t("cycles.assignees.title")}
            </h2>
            {assignees.map((row) => (
              <div
                key={row.assignee?.address ?? row.assignee?.githubLogin ?? ""}
                className="flex justify-between border-b py-1.5 text-sm"
              >
                <span>{assigneeName(row, props.members ?? [])}</span>
                <span className="text-muted-foreground">
                  {t("cycles.assignees.row", {
                    total: row.total,
                    completed: row.completed,
                  })}
                  {estimates
                    ? ` · ${t("cycles.assignees.points", {
                        points: row.points,
                        completed: row.completedPoints,
                      })}`
                    : ""}
                </span>
              </div>
            ))}
          </section>
        </TabsContent>
      </Tabs>
      {transfer.node}
    </div>
  );
}

function assigneeName(row: AssigneeProgress, members: readonly MemberInfo[]) {
  const { address, githubLogin } = row.assignee ?? {};
  if (address)
    return memberName(
      members.find((m) => m.address === address.toLowerCase()),
      address,
    );
  return githubLogin ?? t("cycles.assignees.unassigned");
}

function ScopeNumbers(props: { detail: Detail; points: boolean }) {
  const numbers = props.points ? props.detail.points : props.detail.count;
  const entries: [string, number | null][] = [
    [t("cycles.scope.scope"), numbers.scope],
    [t("cycles.scope.started"), numbers.started],
    [t("cycles.scope.completed"), numbers.completed],
    [t("cycles.scope.canceled"), numbers.canceled],
    [t("cycles.scope.added"), numbers.addedAfterStart],
    [t("cycles.scope.removed"), numbers.removed],
    [t("cycles.scope.carried"), numbers.carriedOverIn],
    [t("cycles.scope.left"), numbers.leftUnfinished],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
      {entries
        .filter(([, value]) => value !== null)
        .map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** The Tickets tab of the real route: the project work view with `cycle = this cycle` locked (09 "Cycle detail"). */
export function CycleTickets(props: { projectId: string; cycleId: string }) {
  const fixed = useMemo<FixedView[]>(
    () => [
      {
        id: `cycle-${props.cycleId}`,
        label: t("cycles.detail.tickets"),
        base: fixedBase("board"),
        fixedFilters: [cycleFilter(props.cycleId)],
      },
    ],
    [props.cycleId],
  );
  return (
    <ViewScreen
      scope={{ kind: "project", projectId: props.projectId }}
      tabScope={{ kind: "project", projectId: props.projectId }}
      fixed={fixed}
      activeFixed={fixed[0].id}
      onSelectFixed={() => undefined}
      savedViewId={null}
      onOpenView={() => undefined}
      savedTabs={false}
    />
  );
}

export function cycleFilter(cycleId: string): FilterSet {
  return {
    ...EMPTY_FILTER_SET,
    conditions: [{ id: "cycle", field: "cycle", op: "is", values: [cycleId] }],
  };
}
