// One issue view (06 "Where issues are listed"): the view row with tabs
// and toolbar, the filter pills, the edit bar of unsaved changes, the board
// or table, the bulk bar, and the view's keyboard shortcuts.
import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import {
  CalendarDays,
  GanttChart,
  LayoutGrid,
  Rows3,
  Search,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import type { IssueRow } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import { useInitiatives } from "./data/use-initiatives.js";
import { useViewsWorkspace } from "./data/use-workspace.js";
import { isMod, isSingleKeyTarget, onShortcut } from "../../shell/shortcuts.js";
import { t } from "../../strings/index.js";
import { publishActionTarget } from "./actions/action-target.js";
import { useOpenIssueRow } from "./actions/open-issue.js";
import { matchingCount, useMatchingRows } from "./actions/select-matching.js";
import { IssueDialogs, type IssueDialog } from "./actions/issue-dialogs.js";
import { useRecordRecentIssue } from "../../lib/account.js";
import { useGo, useOpenIssue, withIssue } from "../../lib/links.js";
import { publishPrefillSource } from "../issue/prefill-source.js";
import { dialogPrefill } from "./data/create-issue.js";
import { Board } from "./board.js";
import { BulkBar } from "./bulk-bar.js";
import {
  tabScopeKey,
  useSavedViewActions,
  useScopeViews,
  type TabScope,
} from "./data/saved-views.js";
import { CalendarScreen, TimelineScreen } from "./dated-layouts.js";
import { browserProfile } from "../../lib/browser-profile.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { localIssueRows, localMatches } from "./model/local-rows.js";
import { useIssueList } from "./data/use-issue-list.js";
import { useViewState } from "./data/use-view-state.js";
import { DisplayPanel } from "./display-panel.js";
import { FilterMenu, FilterPills } from "./filter-bar.js";
import { useDebounced } from "./hooks.js";
import { composeGroups } from "./model/compose.js";
import {
  AVAILABLE_LAYOUTS,
  defaultDisplay,
  hideOffFeatures,
  restoreHidden,
  type Display,
  type Layout,
  type ListLayout,
} from "./model/display.js";
import { featuresIn, matchContext, type FilterSet } from "./model/filters.js";
import { collapsedByDefault, isCollapsed, type Scope } from "./model/groups.js";
import { buildQuery } from "./model/query.js";
import type { SavedView, ViewBase } from "./model/view-state.js";
import { canWrite, memberName, issueKey } from "./model/workspace.js";
import { ListState } from "./states.js";
import { useTree } from "./tree/use-tree.js";
import { useViewEdits } from "./undo/use-view-edits.js";
import { Table } from "./table.js";
import { ViewProvider, useSelection, type ViewApi } from "./view-context.js";
import {
  ConfirmDialog,
  SaveViewDialog,
  ViewTabs,
  type FixedTab,
} from "./view-tabs.js";

const NO_FILTERS: readonly FilterSet[] = [];

export type FixedView = {
  id: string;
  label: string;
  base: ViewBase;
  /** Filters the user can't edit, such as a My issues tab's (06 "Fixed and locked filters"). */
  fixedFilters: readonly FilterSet[];
  myIssues?: boolean;
  /** The empty state of 06 for this tab. */
  empty?: "assigned" | "created" | "agent";
};

export type ViewScreenProps = {
  scope: Scope;
  tabScope: TabScope;
  fixed: FixedView[];
  activeFixed: string;
  onSelectFixed: (id: string) => void;
  savedViewId: string | null;
  onOpenView: (id: string) => void;
  /** False on My issues, whose tabs are fixed (06 "Workspace views"). */
  savedTabs?: boolean;
  /** Where New issue goes when neither the scope nor a clicked group names a project. */
  newIssueProjectId?: string;
};

export function ViewScreen(props: ViewScreenProps) {
  const workspace = useViewsWorkspace()!;
  const initiatives = useInitiatives(
    workspace.workspaceId,
    workspace.projects.some((p) => p.features.initiatives),
  );
  const data = useMemo(
    () => (initiatives ? { ...workspace, initiatives } : workspace),
    [workspace, initiatives],
  );
  const navigate = useNavigate();
  const scopeViews = useScopeViews(props.tabScope);
  const viewActions = useSavedViewActions();
  const allViews = [...scopeViews.visible, ...scopeViews.hidden];
  const saved = props.savedViewId
    ? allViews.find((v) => v.id === props.savedViewId)
    : undefined;
  const fixed =
    props.fixed.find((f) => f.id === props.activeFixed) ?? props.fixed[0];
  const base = saved?.base ?? fixed.base;
  const overlayId = saved
    ? saved.id
    : `fixed:${data.workspaceId}:${tabScopeKey(props.tabScope)}:${fixed.id}`;
  const state = useViewState(overlayId, base, saved);
  const { effective } = state;
  const features = useMemo(
    () => featuresIn(data, props.scope),
    [data, props.scope],
  );
  // The grouping and column of a feature that is off are hidden, not erased (09).
  const display = useMemo(
    () => hideOffFeatures(effective.display, features),
    [effective.display, features],
  );
  const layout: Layout = AVAILABLE_LAYOUTS.includes(effective.layout)
    ? effective.layout
    : "board";
  const dated = layout === "timeline" || layout === "calendar";
  // The board and table machinery below runs for their layouts only.
  const listLayout: ListLayout = layout === "table" ? "table" : "board";
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 150);
  const [filterOpen, setFilterOpen] = useState(false);
  const [dialog, setDialog] = useState<
    | { kind: "create"; from?: SavedView }
    | { kind: "rename"; view: SavedView }
    | { kind: "delete"; view: SavedView }
    | null
  >(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const fixedFilters = saved ? NO_FILTERS : fixed.fixedFilters;
  const filterSets = useMemo(
    () => [...fixedFilters, effective.filters],
    [fixedFilters, effective.filters],
  );
  const myIssues = !saved && !!fixed.myIssues;

  const query = useMemo(
    () =>
      state.ready && !dated
        ? buildQuery({
            workspaceId: data.workspaceId,
            scope: props.scope,
            filterSets,
            search: debouncedSearch,
            display,
            layout: listLayout,
          })
        : null,
    [
      state.ready,
      dated,
      data.workspaceId,
      props.scope,
      filterSets,
      debouncedSearch,
      display,
      listLayout,
    ],
  );
  const indexed = useIssueList(query);
  const documents = useOptionalWorkspace();
  const offline = browserProfile() && indexed.status.kind === "offline";
  const local = useMemo(
    () => (offline && documents ? localIssueRows(documents) : undefined),
    [offline, documents],
  );
  const rows = useMemo(
    () =>
      local && query ? localMatches(local, query, indexed.overlays) : undefined,
    [local, query, indexed.overlays],
  );
  const list = rows
    ? { ...indexed, rowsById: rows, status: { kind: "ready" as const } }
    : indexed;

  const match = useMemo(
    () => matchContext(data, props.scope, new Date()),
    [data, props.scope],
  );
  const listDisplay = display[listLayout];
  const groups = useMemo(
    () =>
      composeGroups({
        groups: rows ? [] : list.groups,
        local: rows,
        overlays: list.overlays,
        group: listDisplay.group,
        subGroup: listDisplay.subGroup,
        ordering: listDisplay.ordering,
        showEmptyGroups: listDisplay.showEmptyGroups && !debouncedSearch,
        filterSets,
        match,
        data,
        scope: props.scope,
      }),
    [
      list.groups,
      rows,
      list.overlays,
      listDisplay,
      debouncedSearch,
      filterSets,
      match,
      data,
      props.scope,
    ],
  );
  const order = useMemo(() => {
    const rows: IssueRow[] = [];
    const seen = new Set<string>();
    for (const g of groups) {
      if (listLayout === "board" && display.board.hiddenGroups.includes(g.key))
        continue;
      const collapsed = isCollapsed(
        listDisplay.groupCollapse,
        g.key,
        collapsedByDefault(
          g.key,
          listDisplay.group,
          data,
          props.scope,
          myIssues,
        ),
      );
      if (collapsed && listDisplay.group !== "none") continue;
      for (const r of g.rows) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        rows.push(r);
      }
    }
    return rows;
  }, [
    groups,
    listLayout,
    display.board.hiddenGroups,
    listDisplay,
    data,
    props.scope,
    myIssues,
  ]);
  const selection = useSelection(order);
  const tree = useTree({
    rows: order,
    display: listDisplay,
    showArchived: display.showArchived,
    workspaceId: data.workspaceId,
  });

  useEffect(() => {
    selection.clear();
    // Selection clears on layout or view change (06).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, overlayId]);
  const matching = useMatchingRows(query, list.rowsById);
  useEffect(() => {
    // Issues that leave the view are deselected; "all matching" keeps the unloaded ones.
    const ids = new Set(order.map((r) => r.id));
    const kept = [...selection.ids].filter(
      (id) => ids.has(id) || matching.extra.has(id),
    );
    if (kept.length !== selection.ids.size) selection.set(kept);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order]);
  const { rowOf, forget, extra } = matching;
  useEffect(() => {
    if (selection.ids.size === 0 && extra.size > 0) forget();
  }, [selection.ids.size, extra.size, forget]);

  const writer = canWrite(data.role);
  const edits = useViewEdits({ data, list, scope: props.scope });
  const [issueDialog, setIssueDialog] = useState<IssueDialog>(null);
  const openRef = useSearch({
    strict: false,
    select: (search: Record<string, unknown>) =>
      typeof search.issue === "string" ? search.issue : undefined,
  });
  const openRow = useOpenIssueRow(openRef, list.rowsById, data.workspaceId);
  const recordRecent = useRecordRecentIssue(data.workspaceId);
  const openId = openRow?.id;
  useEffect(() => {
    if (openId) recordRecent(openId);
  }, [openId, recordRecent]);
  const selectedRows = useMemo(
    () =>
      [...selection.ids]
        .map((id) => rowOf(id))
        .filter((r): r is IssueRow => !!r),
    [selection.ids, rowOf],
  );
  useEffect(() => {
    const rows = selectedRows.length ? selectedRows : openRow ? [openRow] : [];
    publishActionTarget(
      rows.length
        ? {
            rows,
            data,
            scope: props.scope,
            bulk: edits.bulk,
            dialog: (kind, target) => setIssueDialog({ kind, rows: target }),
          }
        : null,
    );
  }, [selectedRows, openRow, data, props.scope, edits.bulk]);
  useEffect(() => () => publishActionTarget(null), []);

  const openInMode = useOpenIssue();
  const go = useGo();
  const here = useRouterState({
    select: (s) => `${s.location.pathname}${s.location.searchStr}`,
  });
  const openIssue = useCallback(
    (row: IssueRow, mode: "default" | "page" | "tab" = "default") => {
      const key = issueKey(row, data);
      const ref = row.key ?? row.id;
      if (mode === "tab") {
        window.open(`/${data.slug}/issue/${ref}`, "_blank", "noopener");
        return;
      }
      openInMode(
        data.slug,
        mode === "page" ? ref : (row.key ?? key),
        mode === "page" ? "page" : undefined,
      );
    },
    [data, openInMode],
  );

  const setDisplay = useCallback(
    (edited: Display) =>
      state.change({
        display: restoreHidden(edited, effective.display, features),
      }),
    [state, effective.display, features],
  );
  const setLayout = (next: Layout) => state.change({ layout: next });
  const setFilters = (filters: FilterSet) => state.change({ filters });

  const api: ViewApi = {
    data,
    scope: props.scope,
    layout: listLayout,
    activeLayout: layout,
    match,
    newIssueProject: props.newIssueProjectId,
    display,
    setDisplay,
    list,
    groups,
    order,
    selection,
    myIssues,
    canEdit: writer,
    filterSets,
    openIssue,
    apply: edits.apply,
    bulk: edits.bulk,
    tree,
    search: debouncedSearch,
    rowOf: matching.rowOf,
    matching: {
      count: matchingCount(groups, query),
      busy: matching.busy,
      selectAll: () =>
        void matching.loadAll().then((ids) => selection.set(ids)),
    },
    issueDialog: (kind, rows) => setIssueDialog({ kind, rows }),
    newIssueIn: (groupKey) =>
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({
          ...prev,
          newIssue: "1",
          group: groupKey,
        }),
      } as never),
  };

  // The dialog opened from this view takes its filters and clicked column (05).
  const prefillView = {
    display,
    layout: listLayout,
    scope: props.scope,
    filterSets,
    newIssueProject: props.newIssueProjectId,
  };
  const prefillRef = useRef(prefillView);
  prefillRef.current = prefillView;
  useEffect(() => {
    publishPrefillSource((groupKey) =>
      dialogPrefill(prefillRef.current, data, groupKey),
    );
    return () => publishPrefillSource(null);
  }, [data]);

  useEffect(() =>
    onShortcut((event) => {
      if (event.key === "Escape") {
        if (selection.ids.size) {
          selection.clear();
          return true;
        }
        return false;
      }
      if (
        isMod(event) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "z"
      ) {
        if (!isSingleKeyTarget(event.target)) return false;
        edits.undoLast();
        return true;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "a" &&
        !event.altKey
      ) {
        if (isSingleKeyTarget(event.target)) {
          selection.set(order.map((r) => r.id));
          return true;
        }
        return false;
      }
      if (
        !isSingleKeyTarget(event.target) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return false;
      switch (event.key) {
        case "f":
        case "F":
          setFilterOpen(true);
          return true;
        case "/":
          searchRef.current?.focus();
          return true;
        case "1":
          setLayout("board");
          return true;
        case "2":
          setLayout("table");
          return true;
        case "3":
          setLayout("timeline");
          return true;
        case "4":
          setLayout("calendar");
          return true;
        case "ArrowDown":
        case "ArrowUp":
          // With an issue open in the panel, ↑/↓ step it through the view (06).
          return openRef ? stepPanel(event.key) : moveFocus(event.key);
        case "ArrowLeft":
        case "ArrowRight":
          return moveFocus(event.key);
        case "Enter": {
          const row = order.find((r) => r.id === selection.focused);
          if (!row) return false;
          openIssue(row);
          return true;
        }
        default:
          return false;
      }
    }),
  );

  const stepPanel = (key: string) => {
    const index = order.findIndex(
      (r) => r.id === openRow?.id || r.key === openRef || r.id === openRef,
    );
    const next = order[index + (key === "ArrowDown" ? 1 : -1)];
    if (index === -1 || !next) return index !== -1;
    selection.setFocused(next.id);
    // Stepping replaces the entry, so Back still closes the panel.
    go(withIssue(here, next.key ?? issueKey(next, data)), { replace: true });
    return true;
  };

  const moveFocus = (key: string) => {
    if (order.length === 0) return false;
    const index = order.findIndex((r) => r.id === selection.focused);
    let next = index;
    if (key === "ArrowDown") next = Math.min(order.length - 1, index + 1);
    else if (key === "ArrowUp") next = Math.max(0, index - 1);
    else if (listLayout === "board") {
      // Columns with a shown card, in board order; empty and collapsed ones are skipped.
      const shown = new Set(order.map((r) => r.id));
      const columns = groups.filter((g) => g.rows.some((r) => shown.has(r.id)));
      const column = columns.findIndex((g) =>
        g.rows.some((r) => r.id === selection.focused),
      );
      const target = columns[column + (key === "ArrowRight" ? 1 : -1)];
      const row = target?.rows.find((r) => shown.has(r.id));
      if (row) next = order.findIndex((r) => r.id === row.id);
    } else return false;
    const row = order[Math.max(0, next)];
    selection.setFocused(row.id);
    document
      .querySelector<HTMLElement>(
        `[data-issue="${CSS.escape(row.key ?? row.id)}"]`,
      )
      ?.focus();
    return true;
  };

  const writableView =
    saved && (saved.private ? saved.ownerAddress === data.viewer : writer);
  const remoteBy = saved?.lastSigner
    ? memberName(
        data.members.find((m) => m.address === saved.lastSigner),
        saved.lastSigner,
      )
    : "";

  const fixedTabs: FixedTab[] = props.fixed.map((f) => ({
    id: f.id,
    label: f.label,
    onSelect: () => props.onSelectFixed(f.id),
  }));

  return (
    <ViewProvider value={api}>
      <div className="relative flex h-full min-h-0 flex-col">
        {edits.dialog}
        <div className="flex items-center gap-2 border-b px-3 py-1.5">
          <ViewTabs
            fixed={fixedTabs}
            activeFixed={saved ? null : fixed.id}
            views={props.savedTabs === false ? [] : scopeViews.visible}
            hidden={props.savedTabs === false ? [] : scopeViews.hidden}
            activeView={saved?.id ?? null}
            dirty={effective.dirty}
            favorites={scopeViews.favorites}
            viewer={data.viewer}
            canCreate={writer}
            canWriteShared={writer}
            actions={{
              onSelect: (view) => props.onOpenView(view.id),
              onCreate: () => setDialog({ kind: "create" }),
              onRename: (view) => setDialog({ kind: "rename", view }),
              onIcon: (view, icon) => void viewActions.setIcon(view.id, icon),
              onDuplicate: (view) => setDialog({ kind: "create", from: view }),
              onShare: (view) =>
                void viewActions
                  .share(view.id)
                  .then(() =>
                    toast(t("views.tabs.sharedToast", { name: view.name })),
                  ),
              onFavorite: (view, on) =>
                void viewActions.setFavorite(view.id, on, Date.now()),
              onHide: (view) =>
                void viewActions.setTabs(props.tabScope, {
                  order: scopeViews.tabs.order,
                  hidden: [...scopeViews.tabs.hidden, view.id],
                }),
              onUnhide: (view) =>
                void viewActions.setTabs(props.tabScope, {
                  order: scopeViews.tabs.order,
                  hidden: scopeViews.tabs.hidden.filter((id) => id !== view.id),
                }),
              onDelete: (view) => setDialog({ kind: "delete", view }),
              onReorder: (ids) =>
                void viewActions.setTabs(props.tabScope, {
                  order: [...ids, ...scopeViews.hidden.map((v) => v.id)],
                  hidden: scopeViews.tabs.hidden,
                }),
            }}
          />
          <div className="ms-auto flex shrink-0 items-center gap-1">
            <label className="relative flex items-center">
              <Search
                aria-hidden
                className="absolute start-2 size-3.5 text-muted-foreground"
              />
              <input
                ref={searchRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setSearch("");
                    e.currentTarget.blur();
                  }
                }}
                aria-label={t("views.toolbar.search")}
                placeholder={t("views.toolbar.search")}
                aria-keyshortcuts="/"
                className="h-8 w-48 rounded-md bg-transparent ps-7 pe-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
              />
            </label>
            <FilterMenu
              filters={effective.filters}
              onChange={setFilters}
              open={filterOpen}
              onOpenChange={setFilterOpen}
            />
            <DisplayPanel
              onReset={() => state.change({ display: defaultDisplay() })}
            />
            <div
              role="radiogroup"
              aria-label={t("views.toolbar.layout")}
              className="flex items-center rounded-md bg-muted p-0.5"
            >
              {AVAILABLE_LAYOUTS.map((l, i) => {
                const Icon = {
                  board: LayoutGrid,
                  table: Rows3,
                  timeline: GanttChart,
                  calendar: CalendarDays,
                }[l];
                return (
                  <button
                    key={l}
                    type="button"
                    role="radio"
                    aria-checked={layout === l}
                    aria-label={t(`views.layout.${l}`)}
                    aria-keyshortcuts={String(i + 1)}
                    title={t(`views.layout.${l}`)}
                    onClick={() => setLayout(l)}
                    className={cn(
                      "flex size-7 items-center justify-center rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      layout === l
                        ? "bg-background text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    <Icon className="size-3.5" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <FilterPills
          filters={effective.filters}
          dropped={effective.dropped}
          onChange={setFilters}
        />
        {(effective.dirty || state.remoteChange) && (
          <div
            role="status"
            data-testid="edit-bar"
            className="flex h-9 items-center gap-2 bg-muted px-4 text-xs"
          >
            {state.remoteChange ? (
              <>
                <span>{t("views.edit.remote", { name: remoteBy })}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7"
                  onClick={state.discard}
                >
                  {t("views.edit.reload")}
                </Button>
              </>
            ) : (
              <>
                <span>{t("views.edit.unsaved")}</span>
                {writableView && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7"
                    onClick={() => void state.save()}
                  >
                    {t("views.edit.save")}
                  </Button>
                )}
                {writer && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7"
                    onClick={() => setDialog({ kind: "create" })}
                  >
                    {t("views.edit.saveAs")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7"
                  onClick={state.discard}
                >
                  {t("views.edit.discard")}
                </Button>
              </>
            )}
          </div>
        )}
        <div className="relative flex min-h-0 flex-1 flex-col">
          {layout === "timeline" ? (
            <TimelineScreen filterSets={filterSets} search={debouncedSearch} />
          ) : layout === "calendar" ? (
            <CalendarScreen filterSets={filterSets} search={debouncedSearch} />
          ) : (
            <ListState
              status={list.status}
              projectId={
                props.scope.kind === "project"
                  ? props.scope.projectId
                  : undefined
              }
              empty={groups.every((g) => g.count === 0 && g.rows.length === 0)}
              filtered={filterSets.some((s) => s.conditions.length > 0)}
              search={debouncedSearch}
              myIssuesEmpty={fixed.empty}
              onClear={() =>
                setFilters({ ...effective.filters, conditions: [] })
              }
              onDiscard={effective.dirty ? state.discard : undefined}
              onRetry={list.retry}
              onSearchAll={
                props.scope.kind === "project"
                  ? () =>
                      void navigate({
                        to: "/$workspace/all",
                        params: { workspace: data.slug },
                      } as never)
                  : undefined
              }
            >
              {layout === "board" ? <Board /> : <Table />}
            </ListState>
          )}
          <BulkBar progress={edits.progress} />
        </div>
      </div>
      <IssueDialogs dialog={issueDialog} onClose={() => setIssueDialog(null)} />
      {dialog?.kind === "create" && (
        <SaveViewDialog
          open
          mode="create"
          initial={
            dialog.from
              ? {
                  name: t("views.tabs.copyName", { name: dialog.from.name }),
                  icon: dialog.from.icon,
                }
              : undefined
          }
          onOpenChange={(open) => !open && setDialog(null)}
          onSubmit={async (input) => {
            const source = dialog.from ? dialog.from.base : { ...effective };
            const id = await viewActions.create({
              ...input,
              scope: props.tabScope,
              base: { ...source, layout: source.layout },
              position: Date.now(),
            });
            if (!dialog.from) state.discard();
            props.onOpenView(id);
          }}
        />
      )}
      {dialog?.kind === "rename" && (
        <SaveViewDialog
          open
          mode="rename"
          initial={{ name: dialog.view.name, icon: dialog.view.icon }}
          onOpenChange={(open) => !open && setDialog(null)}
          onSubmit={(input) => viewActions.rename(dialog.view.id, input.name)}
        />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          open
          title={t("views.delete.title", { name: dialog.view.name })}
          body={t("views.delete.body")}
          confirm={t("views.tabs.delete")}
          onOpenChange={(open) => !open && setDialog(null)}
          onConfirm={() => {
            const view = dialog.view;
            void viewActions
              .remove(view.id)
              .then(() => {
                if (saved?.id === view.id)
                  props.onSelectFixed(props.fixed[0].id);
              })
              .catch(() => toast.error(t("views.delete.failed")));
          }}
        />
      )}
    </ViewProvider>
  );
}
