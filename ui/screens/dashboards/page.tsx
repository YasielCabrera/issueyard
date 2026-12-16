// The Dashboards page of a scope (11 "Dashboards page", 12 §5.8): one toolbar
// row with the scope's dashboards as tabs, how fresh the page is and the edit
// controls, then the grid with its edit mode, or the built-in Overview while
// the scope has no dashboard.
import { useBlocker } from "@tanstack/react-router";
import { LayoutDashboard, MoreHorizontal, Plus } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { DashboardV1 } from "../../../document-models/index.js";
import { failureToast } from "../../components/failure-toast.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { Input } from "../../components/ui/input.js";
import { errorCodeOf } from "../../lib/errors.js";
import { cn } from "../../lib/utils.js";
import { AppLink, useGo } from "../../lib/links.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { atLeast } from "../../lib/workspace.js";
import { NotFound } from "../../shell/not-found.js";
import { t } from "../../strings/index.js";
import { VIEW_ICONS } from "../views/data/saved-views.js";
import { ViewIconGlyph } from "../views/view-tabs.js";
import { useViewsWorkspace } from "../views/data/use-workspace.js";
import { catalogEntry, type DashboardScope } from "./catalog.js";
import {
  useDashboardFavorites,
  useDashboardWriter,
  useLastDashboard,
  useScopeDashboards,
  type DashboardDoc,
  type DashboardScopeRef,
} from "./documents.js";
import {
  AddWidgetPanel,
  StaleDialog,
  WidgetSettings,
  useLayoutDraft,
} from "./edit.js";
import { DashboardGrid, useNarrow } from "./grid.js";
import { openAsView } from "./open-as-view.js";
import { OVERVIEW_ID, defaultOverview, type Widget } from "./overview.js";
import { readWidgetConfig } from "./config.js";
import type { FilterSet } from "../../../packages/filters/src/index.js";
import { viewerTimeZone, viewerToday } from "./today.js";
import {
  FreshnessIndicator,
  FreshnessScope,
  pageFreshness,
  useFreshnessBoard,
} from "./freshness.js";
import { WidgetFrame, headerContextOf } from "./widget-frame.js";
import { WidgetBody } from "./widgets/index.js";
import type { WidgetActions, WidgetContext } from "./widgets/shared.js";

const at = () => new Date().toISOString();

const scrollIntoView = (node: HTMLElement | null) =>
  node?.scrollIntoView({ block: "nearest", inline: "nearest" });

/** The route of a dashboard of the scope: its document id, or `overview`. */
export const dashboardPath = (
  slug: string,
  projectKey: string | null,
  id: string,
) =>
  projectKey
    ? `/${slug}/${encodeURIComponent(projectKey)}/dashboards/${id}`
    : `/${slug}/dashboards/${id}`;

/** The scope a Dashboards route belongs to, with the project's key and features. */
export function useDashboardScope(projectKey: string | undefined) {
  const workspace = useViewsWorkspace();
  const project = projectKey
    ? workspace?.projects.find(
        (p) => p.key.toUpperCase() === projectKey.toUpperCase(),
      )
    : undefined;
  const scope: DashboardScopeRef | null = !workspace
    ? null
    : projectKey
      ? project
        ? { kind: "PROJECT", projectId: project.id }
        : null
      : { kind: "WORKSPACE" };
  return { workspace, project, scope };
}

/** The Dashboards index: the last viewed or first dashboard, else `overview`. */
export function DashboardsIndex(props: { projectKey?: string }) {
  const { workspace, project, scope } = useDashboardScope(props.projectKey);
  const dashboards = useScopeDashboards(scope ?? { kind: "WORKSPACE" });
  const { last } = useLastDashboard(project?.id ?? workspace?.workspaceId);
  const go = useGo();
  const slug = workspace?.slug;
  const key = project?.key ?? null;
  useEffect(() => {
    if (!slug || !scope) return;
    const target =
      dashboards.find((d) => d.id === last) ?? dashboards[0] ?? null;
    go(dashboardPath(slug, key, target?.id ?? OVERVIEW_ID), { replace: true });
  }, [slug, scope, dashboards, last, go, key]);
  return null;
}

export function DashboardsPage(props: {
  projectKey?: string;
  dashboardId: string;
}) {
  const { workspace, project, scope } = useDashboardScope(props.projectKey);
  const dashboards = useScopeDashboards(scope ?? { kind: "WORKSPACE" });
  const { last, remember } = useLastDashboard(
    project?.id ?? workspace?.workspaceId,
  );
  const go = useGo();
  const current =
    props.dashboardId === OVERVIEW_ID
      ? null
      : (dashboards.find((d) => d.id === props.dashboardId) ?? undefined);
  const id = current?.id;
  const [toolbarEnd, setToolbarEnd] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (id) remember(id);
  }, [id, remember]);

  const slug = workspace?.slug;
  const key = project?.key ?? null;
  useEffect(() => {
    if (!slug || props.dashboardId !== OVERVIEW_ID || dashboards.length === 0)
      return;
    const target = dashboards.find((d) => d.id === last) ?? dashboards[0];
    go(dashboardPath(slug, key, target.id), { replace: true });
  }, [slug, props.dashboardId, dashboards, last, go, key]);

  if (!workspace || !scope || !slug) return <NotFound />;
  if (current === undefined) return <NotFound />;
  const scopeKind: DashboardScope = scope.kind;
  return (
    <div className="flex flex-col gap-4 px-6 py-4">
      <div className="@container flex min-w-0 items-center gap-2">
        <DashboardTabs
          dashboards={dashboards}
          activeId={current?.id ?? OVERVIEW_ID}
          scope={scope}
          scopeKind={scopeKind}
          slug={slug}
          projectKey={key}
          workspaceId={workspace.workspaceId}
          canEdit={atLeast(workspace.role, "member")}
        />
        <div
          ref={setToolbarEnd}
          className="ms-auto flex shrink-0 items-center gap-2"
        />
      </div>
      <DashboardBody
        key={current?.id ?? OVERVIEW_ID}
        dashboard={current}
        scope={scope}
        scopeKind={scopeKind}
        projectKey={key}
        cyclesOn={project?.features.cycles ?? false}
        toolbarEnd={toolbarEnd}
      />
    </div>
  );
}

function DashboardTabs(props: {
  dashboards: DashboardDoc[];
  activeId: string;
  scope: DashboardScopeRef;
  scopeKind: DashboardScope;
  slug: string;
  projectKey: string | null;
  workspaceId: string;
  canEdit: boolean;
}) {
  const { dashboards, activeId, slug, projectKey } = props;
  const writer = useDashboardWriter();
  const index = useIndexApi();
  const data = useOptionalWorkspace();
  const favorites = useDashboardFavorites(props.workspaceId);
  const go = useGo();
  const [naming, setNaming] = useState<
    | { kind: "create" }
    | { kind: "rename"; dashboard: DashboardDoc }
    | { kind: "delete"; dashboard: DashboardDoc }
    | null
  >(null);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<string>("");
  const nextPosition = () =>
    dashboards.reduce((max, d) => Math.max(max, d.position), 0) + 1;

  const create = async (
    title: string,
    widgets: Widget[],
    iconName: string | null,
  ) => {
    if (!writer || !data) return;
    try {
      const created = await writer.create({
        driveId: data.driveId,
        workspace: data.workspace.state.global,
        name: title,
        icon: iconName,
        scope: props.scope,
        position: nextPosition(),
        widgets,
      });
      go(dashboardPath(slug, projectKey, created));
    } catch (error) {
      failureToast(t("dashboards.failed.create"), error);
    }
  };

  const submit = async () => {
    const title = name.trim();
    if (!title || !naming) return;
    if (naming.kind === "create") await create(title, [], icon || null);
    else if (naming.kind === "rename" && writer)
      await writer
        .execute(naming.dashboard.id, [
          DashboardV1.actions.setDashboardDetails({ name: title, at: at() }),
        ])
        .catch((error: unknown) =>
          failureToast(t("dashboards.failed.rename"), error),
        );
    setNaming(null);
  };

  const remove = async (dashboard: DashboardDoc) => {
    if (!index) return;
    try {
      await index.deleteWorkspaceDocument({
        workspaceId: props.workspaceId,
        documentId: dashboard.id,
      });
      go(dashboardPath(slug, projectKey, OVERVIEW_ID), { replace: true });
    } catch (error) {
      failureToast(t("dashboards.failed.delete"), error);
    }
    setNaming(null);
  };

  const tab = (active: boolean) =>
    cn(
      "flex shrink-0 items-center rounded-md",
      active ? "bg-accent" : "hover:bg-accent/60",
    );
  const label = (active: boolean, menu: boolean) =>
    cn(
      "flex max-w-64 min-w-0 items-center gap-1.5 py-1 ps-3 text-sm",
      active ? "text-foreground" : "text-muted-foreground",
      menu ? "pe-1" : "pe-3",
    );
  return (
    <div
      role="tablist"
      aria-label={t("dashboards.tabs")}
      className="-m-0.5 flex min-w-0 items-center gap-1 overflow-x-auto p-0.5 pe-5 [mask-image:linear-gradient(to_left,transparent_0,#000_20px)] [scrollbar-width:none]"
    >
      {dashboards.length === 0 ? (
        <span className={tab(true)}>
          <AppLink
            role="tab"
            aria-selected
            href={dashboardPath(slug, projectKey, OVERVIEW_ID)}
            className={label(true, false)}
          >
            {t("dashboards.overview.tab")}
          </AppLink>
        </span>
      ) : (
        dashboards.map((dashboard) => {
          const active = activeId === dashboard.id;
          const favorite = favorites.favorites.some(
            (f) => f.id === dashboard.id,
          );
          const menu = active && props.canEdit;
          return (
            <span key={dashboard.id} className={tab(active)}>
              <AppLink
                role="tab"
                aria-selected={active}
                title={dashboard.name}
                href={dashboardPath(slug, projectKey, dashboard.id)}
                className={label(active, menu)}
                ref={active ? scrollIntoView : undefined}
              >
                {dashboard.icon && <ViewIconGlyph icon={dashboard.icon} />}
                <span className="truncate">{dashboard.name}</span>
              </AppLink>
              {menu && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="me-1 text-muted-foreground"
                      aria-label={t("dashboards.tab.menu", {
                        name: dashboard.name,
                      })}
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem
                      onSelect={() => {
                        setName(dashboard.name);
                        setNaming({ kind: "rename", dashboard });
                      }}
                    >
                      {t("dashboards.tab.rename")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        void create(
                          t("dashboards.tab.copyName", {
                            name: dashboard.name,
                          }),
                          dashboard.widgets,
                          dashboard.icon,
                        )
                      }
                    >
                      {t("dashboards.tab.duplicate")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        void favorites.set(dashboard.id, !favorite)
                      }
                    >
                      {favorite
                        ? t("dashboards.tab.unfavorite")
                        : t("dashboards.tab.favorite")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => setNaming({ kind: "delete", dashboard })}
                    >
                      {t("dashboards.tab.delete")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </span>
          );
        })
      )}
      {props.canEdit && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          aria-label={t("dashboards.new")}
          onClick={() => {
            setName("");
            setIcon("");
            setNaming({ kind: "create" });
          }}
        >
          <Plus />
        </Button>
      )}
      <Dialog
        open={naming?.kind === "create" || naming?.kind === "rename"}
        onOpenChange={(open) => !open && setNaming(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {naming?.kind === "rename"
                ? t("dashboards.tab.rename")
                : t("dashboards.new")}
            </DialogTitle>
            <DialogDescription>{t("dashboards.nameHint")}</DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={name}
            aria-label={t("dashboards.name")}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && void submit()}
          />
          {naming?.kind === "create" && (
            <select
              aria-label={t("dashboards.icon")}
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={icon}
              onChange={(event) => setIcon(event.target.value)}
            >
              <option value="">{t("dashboards.icon.none")}</option>
              {VIEW_ICONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          )}
          <DialogFooter>
            <Button disabled={!name.trim()} onClick={() => void submit()}>
              {naming?.kind === "rename"
                ? t("dashboards.save")
                : t("dashboards.create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={naming?.kind === "delete"}
        onOpenChange={(open) => !open && setNaming(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("dashboards.delete.title")}</DialogTitle>
            <DialogDescription>
              {naming?.kind === "delete"
                ? t("dashboards.delete.body", { name: naming.dashboard.name })
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNaming(null)}>
              {t("dashboards.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() =>
                naming?.kind === "delete" && void remove(naming.dashboard)
              }
            >
              {t("dashboards.tab.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DashboardBody(props: {
  dashboard: DashboardDoc | null;
  scope: DashboardScopeRef;
  scopeKind: DashboardScope;
  projectKey: string | null;
  cyclesOn: boolean;
  toolbarEnd: HTMLElement | null;
}) {
  const { dashboard } = props;
  const workspace = useViewsWorkspace()!;
  const data = useOptionalWorkspace();
  const writer = useDashboardWriter();
  const go = useGo();
  const narrow = useNarrow();
  const saved = useMemo(
    () =>
      dashboard?.widgets ?? defaultOverview(props.scopeKind, props.cyclesOn),
    [dashboard, props.scopeKind, props.cyclesOn],
  );
  const revision = dashboard?.layoutRevision ?? 0;
  const layout = useLayoutDraft(saved, revision);
  const [signals, setSignals] = useState<Record<string, number>>({});
  const [panel, setPanel] = useState(false);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [saving, setSaving] = useState(false);
  const [landed, setLanded] = useState<{
    after: DashboardDoc | null;
    widgets: Widget[];
  } | null>(null);
  const freshness = useFreshnessBoard();
  const canEdit = atLeast(workspace.role, "member") && !narrow;

  const leaving = useRef(false);
  const blocker = useBlocker({
    shouldBlockFn: () => layout.dirty && !leaving.current,
    enableBeforeUnload: () => layout.dirty,
    withResolver: true,
  });

  const context: WidgetContext = useMemo(
    () => ({
      workspaceId: workspace.workspaceId,
      projectId: props.scope.kind === "PROJECT" ? props.scope.projectId : null,
      slug: workspace.slug,
      projectKey: props.projectKey,
      today: viewerToday(),
      timeZone: viewerTimeZone(),
      cyclesOn: props.cyclesOn,
    }),
    [workspace, props.scope, props.projectKey, props.cyclesOn],
  );

  const send = useCallback(
    async (expected: number) => {
      if (!writer || !layout.draft) return;
      setSaving(true);
      try {
        if (dashboard) {
          await writer.execute(dashboard.id, [
            DashboardV1.actions.setLayout({
              widgets: layout.draft,
              expectedRevision: expected,
              at: at(),
            }),
          ]);
          setLanded({ after: dashboard, widgets: layout.draft });
          layout.discard();
        } else if (data) {
          const created = await writer.create({
            driveId: data.driveId,
            workspace: data.workspace.state.global,
            name: t("dashboards.overview.tab"),
            icon: null,
            scope: props.scope,
            position: 1,
            widgets: layout.draft,
          });
          layout.discard();
          leaving.current = true;
          go(dashboardPath(workspace.slug, props.projectKey, created), {
            replace: true,
          });
        }
      } catch (error) {
        if (errorCodeOf(error as Error) === "STALE_REVISION") setStale(true);
        else failureToast(t("dashboards.failed.layout"), error);
      } finally {
        setSaving(false);
      }
    },
    [
      writer,
      layout,
      dashboard,
      data,
      props.scope,
      props.projectKey,
      workspace,
      go,
    ],
  );

  const widgets =
    layout.draft ?? (landed?.after === dashboard ? landed.widgets : saved);
  const bump = (ids: string[]) =>
    setSignals((current) => {
      const next = { ...current };
      for (const id of ids) next[id] = (next[id] ?? 0) + 1;
      return next;
    });
  const startEditing = (settings: string | null) => {
    setSettingsFor(settings);
    layout.start();
  };
  const target = {
    slug: workspace.slug,
    workspaceId: workspace.workspaceId,
    projectId: context.projectId,
    projectKey: props.projectKey,
  };
  const drill = (filters: FilterSet) => void openAsView(target, filters, go);
  const fresh = pageFreshness(
    freshness.entries,
    widgets.map((widget) => widget.id),
  );

  const toolbar = (
    <>
      {!layout.editing && widgets.length > 0 && (
        <FreshnessIndicator
          value={fresh}
          onRefresh={() => bump(widgets.map((widget) => widget.id))}
        />
      )}
      {canEdit &&
        (layout.editing ? (
          <>
            <Button variant="outline" onClick={() => setPanel(true)}>
              {t("dashboards.edit.addWidget")}
            </Button>
            <Button
              disabled={saving}
              onClick={() => void send(layout.startedAt)}
            >
              {t("dashboards.edit.save")}
            </Button>
            <Button variant="outline" onClick={layout.discard}>
              {t("dashboards.edit.discard")}
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={() => startEditing(null)}>
            {t("dashboards.edit.start")}
          </Button>
        ))}
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      {props.toolbarEnd && createPortal(toolbar, props.toolbarEnd)}
      {widgets.length === 0 && !layout.editing ? (
        <BlankDashboard
          action={
            canEdit && (
              <Button
                onClick={() => {
                  startEditing(null);
                  setPanel(true);
                }}
              >
                <Plus />
                {t("dashboards.edit.addWidget")}
              </Button>
            )
          }
        />
      ) : (
        <DashboardGrid
          widgets={widgets}
          editing={layout.editing}
          minHeight={(type) => catalogEntry(type)?.minH ?? 2}
          onChange={layout.setLayout}
          renderWidget={(widget, handles) => {
            const read = readWidgetConfig(
              widget.type,
              widget.config,
              context.projectId !== null,
            );
            const filters =
              read.kind === "ok"
                ? (read.values.filters as FilterSet | undefined)
                : undefined;
            const actions: WidgetActions = layout.editing
              ? {}
              : {
                  drill,
                  editFilters:
                    canEdit && filters
                      ? () => startEditing(widget.id)
                      : undefined,
                };
            return (
              <FreshnessScope id={widget.id} report={freshness.report}>
                <WidgetFrame
                  widget={widget}
                  handles={handles}
                  editing={layout.editing}
                  context={
                    read.kind === "ok"
                      ? headerContextOf(widget.type, read.values)
                      : ""
                  }
                  onRefresh={() => bump([widget.id])}
                  onRemove={() => layout.remove(widget.id)}
                  onOpenAsView={filters ? () => drill(filters) : undefined}
                  settings={
                    <WidgetSettings
                      widget={widget}
                      projectScoped={context.projectId !== null}
                      defaultOpen={settingsFor === widget.id}
                      onChange={(patch) => layout.update(widget.id, patch)}
                    />
                  }
                >
                  <WidgetBody
                    widget={widget}
                    context={context}
                    signal={signals[widget.id] ?? 0}
                    actions={actions}
                  />
                </WidgetFrame>
              </FreshnessScope>
            );
          }}
        />
      )}
      <AddWidgetPanel
        open={panel}
        scope={props.scopeKind}
        onOpenChange={setPanel}
        onAdd={(type, cell) => {
          layout.add(type, cell);
          setPanel(false);
        }}
      />
      <StaleDialog
        open={stale}
        onReload={() => {
          setStale(false);
          layout.discard();
        }}
        onOverwrite={() => {
          setStale(false);
          void send(revision);
        }}
      />
      <Dialog open={blocker.status === "blocked"}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t("dashboards.leave.title")}</DialogTitle>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => blocker.reset?.()}>
              {t("dashboards.leave.keep")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                layout.discard();
                blocker.proceed?.();
              }}
            >
              {t("dashboards.leave.discard")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A dashboard with no widgets: what it is for, and Add widget for a member. */
function BlankDashboard(props: { action: ReactNode }) {
  return (
    <div className="flex min-h-90 flex-col items-center justify-center gap-3 text-center text-sm">
      <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        <LayoutDashboard className="size-5" aria-hidden />
      </span>
      <p className="max-w-[34ch] text-muted-foreground">
        <strong className="block font-medium text-foreground">
          {t("dashboards.blank.title")}
        </strong>
        {t("dashboards.blank.body")}
      </p>
      {props.action}
    </div>
  );
}
