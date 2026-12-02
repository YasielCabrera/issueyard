// One ticket view (06 "Where tickets are listed"): the view row with tabs
// and toolbar, the filter pills, the edit bar of unsaved changes, the board
// or table, the bulk bar, and the view's keyboard shortcuts.
import { useNavigate } from "@tanstack/react-router";
import { LayoutGrid, Rows3, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import type { TicketRow } from "../../lib/index-client.js";
import { cn } from "../../lib/utils.js";
import { useWorkspace } from "../../lib/workspace-root.js";
import { isSingleKeyTarget, onShortcut } from "../../shell/shortcuts.js";
import { t } from "../../strings/index.js";
import { Board } from "./board.js";
import { BulkBar } from "./bulk-bar.js";
import { useRunEdits } from "./data/dispatch.js";
import {
  tabScopeKey,
  useSavedViewActions,
  useScopeViews,
  type TabScope,
} from "./data/saved-views.js";
import { useTicketList } from "./data/use-ticket-list.js";
import { useViewState } from "./data/use-view-state.js";
import { DisplayPanel } from "./display-panel.js";
import { FilterMenu, FilterPills } from "./filter-bar.js";
import { useDebounced } from "./hooks.js";
import { composeGroups } from "./model/compose.js";
import {
  AVAILABLE_LAYOUTS,
  defaultDisplay,
  type Display,
  type ListLayout,
} from "./model/display.js";
import {
  planBulk,
  type BulkChange,
  type EditPlan,
  type TicketEdit,
} from "./model/edits.js";
import type { FilterSet, MatchContext } from "./model/filters.js";
import { collapsedByDefault, isCollapsed, type Scope } from "./model/groups.js";
import { buildQuery, viewerClock } from "./model/query.js";
import type { SavedView, ViewBase } from "./model/view-state.js";
import {
  canWrite,
  memberName,
  mergeKey,
  ticketKey,
} from "./model/workspace.js";
import { ListState } from "./states.js";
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
  /** Filters the user can't edit, such as a My tickets tab's (06 "Fixed and locked filters"). */
  fixedFilters: readonly FilterSet[];
  myTickets?: boolean;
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
  /** False on My tickets, whose tabs are fixed (06 "Workspace views"). */
  savedTabs?: boolean;
};

export function ViewScreen(props: ViewScreenProps) {
  const data = useWorkspace()!;
  const navigate = useNavigate();
  const scopeViews = useScopeViews(props.tabScope);
  const viewActions = useSavedViewActions();
  const runEdits = useRunEdits();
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
  const layout: ListLayout = AVAILABLE_LAYOUTS.includes(effective.layout)
    ? (effective.layout as ListLayout)
    : "board";
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 150);
  const [filterOpen, setFilterOpen] = useState(false);
  const [dialog, setDialog] = useState<
    | { kind: "create"; from?: SavedView }
    | { kind: "rename"; view: SavedView }
    | { kind: "delete"; view: SavedView }
    | null
  >(null);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const fixedFilters = saved ? NO_FILTERS : fixed.fixedFilters;
  const filterSets = useMemo(
    () => [...fixedFilters, effective.filters],
    [fixedFilters, effective.filters],
  );
  const myTickets = !saved && !!fixed.myTickets;

  const query = useMemo(
    () =>
      state.ready
        ? buildQuery({
            workspaceId: data.workspaceId,
            scope: props.scope,
            filterSets,
            search: debouncedSearch,
            display: effective.display,
            layout,
          })
        : null,
    [
      state.ready,
      data.workspaceId,
      props.scope,
      filterSets,
      debouncedSearch,
      effective.display,
      layout,
    ],
  );
  const list = useTicketList(query);

  const match = useMemo<MatchContext>(
    () => ({
      scope: props.scope.kind,
      viewer: data.viewer,
      today: viewerClock().today,
      statusMergeKey: (projectId, statusId) => {
        const status = data.projects
          .find((p) => p.id === projectId)
          ?.statuses.find((s) => s.id === statusId);
        return status ? mergeKey(status) : undefined;
      },
      labelNameKey: (projectId, labelId) => {
        const label = data.projects
          .find((p) => p.id === projectId)
          ?.labels.find((l) => l.id === labelId);
        return label ? `name:${label.name.toLowerCase()}` : undefined;
      },
    }),
    [data, props.scope.kind],
  );
  const listDisplay = effective.display[layout];
  const groups = useMemo(
    () =>
      composeGroups({
        groups: list.groups,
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
    const rows: TicketRow[] = [];
    const seen = new Set<string>();
    for (const g of groups) {
      if (
        layout === "board" &&
        effective.display.board.hiddenGroups.includes(g.key)
      )
        continue;
      const collapsed = isCollapsed(
        listDisplay.groupCollapse,
        g.key,
        collapsedByDefault(
          g.key,
          listDisplay.group,
          data,
          props.scope,
          myTickets,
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
    layout,
    effective.display.board.hiddenGroups,
    listDisplay,
    data,
    props.scope,
    myTickets,
  ]);
  const selection = useSelection(order);

  useEffect(() => {
    selection.clear();
    // Selection clears on layout or view change (06).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, overlayId]);
  useEffect(() => {
    // Tickets that leave the view are deselected.
    const ids = new Set(order.map((r) => r.id));
    const kept = [...selection.ids].filter((id) => ids.has(id));
    if (kept.length !== selection.ids.size) selection.set(kept);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order]);

  const writer = canWrite(data.role);

  const openTicket = useCallback(
    (row: TicketRow, mode: "default" | "page" | "tab" = "default") => {
      const key = ticketKey(row, data);
      const ref = row.key ?? row.id;
      if (mode === "tab") {
        window.open(`/${data.slug}/ticket/${ref}`, "_blank", "noopener");
        return;
      }
      if (mode === "page") {
        void navigate({
          to: "/$workspace/ticket/$ticketKey",
          params: { workspace: data.slug, ticketKey: ref },
        } as never);
        return;
      }
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({
          ...prev,
          ticket: row.key ?? key,
        }),
      } as never);
    },
    [data, navigate],
  );

  const runPlan = useCallback(
    async (
      plan: EditPlan,
      message: (done: number, total: number) => string,
    ) => {
      for (const skipped of plan.skipped)
        toast.error(
          skipped.reason.kind === "missingStatus"
            ? t("views.drop.missingStatus", {
                project: skipped.reason.project,
                status: skipped.reason.status,
              })
            : skipped.reason.kind === "missingLabel"
              ? t("views.bulk.missingLabel", {
                  key: ticketKey(skipped.row, data),
                  label: skipped.reason.label,
                })
              : t("views.drop.notDroppable"),
        );
      if (plan.edits.length === 0) return;
      list.overlay(
        plan.edits.map((e) => ({
          row: { ...e.row, ...e.patch },
          operations: e.actions.length,
        })),
      );
      setProgress({ done: 0, total: plan.edits.length });
      const result = await runEdits(plan.edits, "actions", (done) =>
        setProgress({ done, total: plan.edits.length }),
      );
      setProgress(null);
      if (result.failed.length) {
        list.dropOverlay(result.failed.map((f) => f.edit.ticketId));
        toast.error(t("views.bulk.failed", { count: result.failed.length }), {
          description: [...new Set(result.failed.map((f) => f.reason))].join(
            "; ",
          ),
        });
      }
      if (result.done.length === 0) return;
      const done = result.done;
      toast(message(done.length, plan.edits.length), {
        action: {
          label: t("views.undo"),
          onClick: () => void undo(done),
        },
      });
    },
    // undo is stable through list and runEdits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, list, runEdits],
  );

  const undo = async (edits: TicketEdit[]) => {
    // Undo applies only where the batch is still what the ticket shows (05 "Undo").
    const current = (id: string) => list.rowsById.get(id);
    const undoable = edits.filter((e) => {
      const row = current(e.ticketId);
      return (
        !row ||
        Object.entries(e.patch).every(
          ([k, v]) =>
            JSON.stringify((row as Record<string, unknown>)[k]) ===
            JSON.stringify(v),
        )
      );
    });
    list.overlay(
      undoable.map((e) => ({ row: e.row, operations: e.undo.length })),
    );
    const result = await runEdits(undoable, "undo");
    const rest = edits.length - result.done.length;
    if (rest > 0) toast(t("views.undo.partial", { count: rest }));
  };

  const apply = useCallback(
    (plan: EditPlan) =>
      runPlan(plan, (done) => {
        const first = plan.edits[0];
        if (done === 1 && first.patch.statusId) {
          const status = data.projects
            .find((p) => p.id === first.row.projectId)
            ?.statuses.find((s) => s.id === first.patch.statusId);
          return t("views.drop.moved", {
            key: ticketKey(first.row, data),
            target: status?.name ?? "",
          });
        }
        return t("views.bulk.updated", { done, total: plan.edits.length });
      }),
    [runPlan, data],
  );

  const bulk = useCallback(
    (rows: readonly TicketRow[], change: BulkChange) =>
      runPlan(
        planBulk(rows, change, props.scope.kind === "workspace", data),
        (done, total) => t("views.bulk.updated", { done, total }),
      ),
    [runPlan, props.scope.kind, data],
  );

  const setDisplay = useCallback(
    (display: Display) => state.change({ display }),
    [state],
  );
  const setLayout = (next: ListLayout) => state.change({ layout: next });
  const setFilters = (filters: FilterSet) => state.change({ filters });

  const api: ViewApi = {
    data,
    scope: props.scope,
    layout,
    display: effective.display,
    setDisplay,
    list,
    groups,
    order,
    selection,
    myTickets,
    canEdit: writer,
    filterSets,
    openTicket,
    apply,
    bulk,
    newTicketIn: (groupKey) =>
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({
          ...prev,
          newTicket: "1",
          group: groupKey,
        }),
      } as never),
  };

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
        case "ArrowDown":
        case "ArrowUp":
        case "ArrowLeft":
        case "ArrowRight":
          return moveFocus(event.key);
        case "Enter": {
          const row = order.find((r) => r.id === selection.focused);
          if (!row) return false;
          openTicket(row);
          return true;
        }
        default:
          return false;
      }
    }),
  );

  const moveFocus = (key: string) => {
    if (order.length === 0) return false;
    const index = order.findIndex((r) => r.id === selection.focused);
    let next = index;
    if (key === "ArrowDown") next = Math.min(order.length - 1, index + 1);
    else if (key === "ArrowUp") next = Math.max(0, index - 1);
    else if (layout === "board") {
      const column = groups.findIndex((g) =>
        g.rows.some((r) => r.id === selection.focused),
      );
      const target = groups[column + (key === "ArrowRight" ? 1 : -1)];
      const row = target?.rows[0];
      if (row) next = order.findIndex((r) => r.id === row.id);
    } else return false;
    const row = order[Math.max(0, next)];
    selection.setFocused(row.id);
    document
      .querySelector<HTMLElement>(
        `[data-ticket="${CSS.escape(row.key ?? row.id)}"]`,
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
              {(["board", "table"] as const).map((l, i) => {
                const Icon = l === "board" ? LayoutGrid : Rows3;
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
        <div className="relative min-h-0 flex-1">
          <ListState
            status={list.status}
            empty={groups.every((g) => g.count === 0 && g.rows.length === 0)}
            filtered={filterSets.some((s) => s.conditions.length > 0)}
            search={debouncedSearch}
            myTicketsEmpty={fixed.empty}
            onClear={() => setFilters({ ...effective.filters, conditions: [] })}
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
          <BulkBar progress={progress} />
        </div>
      </div>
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
