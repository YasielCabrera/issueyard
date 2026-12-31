// The board of 06 "Board" and 12 §5.1: 348 px columns of cards, collapsed
// and hidden columns, swimlanes, drag to pan, and drag and drop (06 "Drag
// and drop").
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronDown,
  ChevronRight,
  EyeOff,
  MoreHorizontal,
  Plus,
} from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../components/ui/context-menu.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { PriorityIcon } from "../../components/priority-icon.js";
import { StatusIcon } from "../../components/status-icon.js";
import type { IssueRow } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import { useDragScroll } from "./drag-scroll.js";
import { useIsNarrow } from "./hooks.js";
import { cellId, type LoadedGroup } from "./model/compose.js";
import type { BoardDisplay, Property } from "./model/display.js";
import { planBoardDrop } from "./model/drop.js";
import {
  collapsedByDefault,
  describeGroup,
  isCollapsed,
  type GroupMeta,
} from "./model/groups.js";
import { projectById, rowSessions } from "./model/workspace.js";
import {
  Avatars,
  DuePill,
  KeyWithAncestors,
  LabelPills,
  MemberAvatar,
  Pill,
  PriorityMark,
  PullRequestPills,
  RowAgentMark,
  SourceMark,
  StatusAgePill,
  SubIssueProgress,
  UpdatedLine,
} from "./issue-bits.js";
import { IssueMenuItems } from "./issue-menu.js";
import { Hits } from "./search/hits.js";
import { NestedChildren, RelationLines } from "./tree/nested.js";
import { useView } from "./view-context.js";
import { viewerClock } from "./model/query.js";

/** Cards list blocking and duplicate relations (06 "Board"). */
const BOARD_RELATIONS = ["BLOCKS", "DUPLICATES"] as const;

/** Cards drag, and the board pans, after this much movement (06 "Drag and drop"). */
const DRAG_DISTANCE = 6;

const has = (properties: readonly Property[], p: Property) =>
  properties.includes(p);

export function Board() {
  const view = useView();
  const display = view.display.board;
  const [dragging, setDragging] = useState<IssueRow[] | null>(null);
  const narrow = useIsNarrow(640);
  const dragEnabled = view.canEdit && !narrow;
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: DRAG_DISTANCE },
    }),
  );
  const scroller = useRef<HTMLDivElement>(null);
  useDragScroll(scroller, DRAG_DISTANCE);

  const lanes = useMemo(() => {
    if (display.subGroup === "none") return [null];
    const keys: string[] = [];
    for (const g of view.groups)
      if (g.subKey !== null && !keys.includes(g.subKey)) keys.push(g.subKey);
    return keys;
  }, [view.groups, display.subGroup]);
  const columns = useMemo(() => {
    const keys: string[] = [];
    for (const g of view.groups) if (!keys.includes(g.key)) keys.push(g.key);
    return keys;
  }, [view.groups]);
  const hidden = columns.filter((key) => display.hiddenGroups.includes(key));
  const shown = columns.filter((key) => !display.hiddenGroups.includes(key));
  const cells = useMemo(
    () => new Map(view.groups.map((g) => [cellId(g.key, g.subKey), g])),
    [view.groups],
  );

  const setBoard = (patch: Partial<BoardDisplay>) =>
    view.setDisplay({ ...view.display, board: { ...display, ...patch } });

  const onDragStart = (event: DragStartEvent) => {
    const row = view.list.rowsById.get(String(event.active.id));
    if (!row) return;
    const moving = view.selection.ids.has(row.id)
      ? view.order.filter((r) => view.selection.ids.has(r.id))
      : [row];
    setDragging(moving);
    view.list.pause(true);
  };

  const onDragEnd = (event: DragEndEvent) => {
    const moving = dragging;
    setDragging(null);
    view.list.pause(false);
    if (!moving || !event.over) return;
    const target = event.over.data.current as
      | { cell: string; before?: string }
      | undefined;
    if (!target) return;
    const plan = planBoardDrop({
      moving,
      target,
      groups: view.groups,
      display,
      workspaceScope: view.scope.kind === "workspace",
      data: view.data,
    });
    if (plan && (plan.edits.length || plan.skipped.length))
      void view.apply(plan);
  };

  return (
    <DndContext
      sensors={dragEnabled ? sensors : []}
      collisionDetection={pointerWithin}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setDragging(null);
        view.list.pause(false);
      }}
    >
      <div
        ref={scroller}
        data-testid="board"
        className="flex h-full min-h-0 flex-col gap-4 overflow-auto p-4 data-[panning]:cursor-grabbing data-[panning]:select-none data-[panning]:**:cursor-grabbing"
      >
        {lanes.map((lane) => (
          <Lane key={lane ?? "all"} lane={lane}>
            <div className="flex min-h-0 flex-1 items-start gap-3">
              {shown.map((key) => (
                <Column
                  key={key}
                  meta={describeGroup(
                    key,
                    display.group,
                    view.data,
                    view.scope,
                  )}
                  cell={cells.get(cellId(key, lane))}
                  lane={lane}
                  dragging={dragging}
                  onCollapse={(collapsed) =>
                    setBoard({
                      groupCollapse: {
                        ...display.groupCollapse,
                        [key]: collapsed,
                      },
                    })
                  }
                  onHide={() =>
                    setBoard({ hiddenGroups: [...display.hiddenGroups, key] })
                  }
                />
              ))}
              {hidden.length > 0 && lane === lanes[0] && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="sm" className="shrink-0">
                      <EyeOff />
                      {t("views.board.hiddenColumns", { count: hidden.length })}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    {hidden.map((key) => (
                      <DropdownMenuItem
                        key={key}
                        onSelect={() =>
                          setBoard({
                            hiddenGroups: display.hiddenGroups.filter(
                              (g) => g !== key,
                            ),
                          })
                        }
                      >
                        {
                          describeGroup(
                            key,
                            display.group,
                            view.data,
                            view.scope,
                          ).label
                        }
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </Lane>
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging && (
          <div className="w-[332px] rounded-md shadow-2xl">
            <CardBody row={dragging[0]} />
            {dragging.length > 1 && (
              <span className="absolute -top-2 -right-2 rounded-full bg-primary px-1.5 text-xs text-primary-foreground tabular-nums">
                {dragging.length}
              </span>
            )}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function Lane(props: { lane: string | null; children: ReactNode }) {
  const view = useView();
  const display = view.display.board;
  if (props.lane === null) return <>{props.children}</>;
  const key = `*/${props.lane}`;
  const collapsed = display.groupCollapse[key] ?? false;
  const meta = describeGroup(
    props.lane,
    display.subGroup,
    view.data,
    view.scope,
  );
  const count = view.groups
    .filter((g) => g.subKey === props.lane)
    .reduce((n, g) => n + g.count, 0);
  return (
    <section aria-label={meta.label} className="flex flex-col gap-2">
      <button
        type="button"
        className="flex items-center gap-2 self-start rounded-sm px-1 text-sm font-medium"
        aria-expanded={!collapsed}
        onClick={() =>
          view.setDisplay({
            ...view.display,
            board: {
              ...display,
              groupCollapse: { ...display.groupCollapse, [key]: !collapsed },
            },
          })
        }
      >
        {collapsed ? (
          <ChevronRight className="size-4" />
        ) : (
          <ChevronDown className="size-4" />
        )}
        <GroupGlyph meta={meta} />
        {meta.label}
        <span className="text-xs text-muted-foreground tabular-nums">
          {count}
        </span>
      </button>
      {!collapsed && props.children}
    </section>
  );
}

export function GroupGlyph(props: { meta: GroupMeta }) {
  const view = useView();
  const { meta } = props;
  if (meta.status)
    return (
      <StatusIcon category={meta.status.category} color={meta.status.color} />
    );
  if (meta.priority) return <PriorityIcon priority={meta.priority} />;
  if (meta.address)
    return <MemberAvatar address={meta.address} data={view.data} size={18} />;
  return null;
}

function Column(props: {
  meta: GroupMeta;
  cell: LoadedGroup | undefined;
  lane: string | null;
  dragging: IssueRow[] | null;
  onCollapse: (collapsed: boolean) => void;
  onHide: () => void;
}) {
  const view = useView();
  const { meta, cell } = props;
  const display = view.display.board;
  const id = cellId(meta.key, props.lane);
  const collapsed =
    props.lane === null &&
    isCollapsed(
      display.groupCollapse,
      meta.key,
      collapsedByDefault(
        meta.key,
        display.group,
        view.data,
        view.scope,
        view.myIssues,
      ),
    );
  const source = props.dragging
    ? view.groups.find((g) =>
        g.rows.some((r) => r.id === props.dragging![0].id),
      )
    : undefined;
  const sameColumn = source && cellId(source.key, source.subKey) === id;
  const blocked =
    !!props.dragging &&
    (!meta.droppable || (sameColumn && display.ordering.field !== "manual"));
  const { setNodeRef, isOver } = useDroppable({
    id: `cell:${id}`,
    data: { cell: id },
    disabled: blocked,
  });
  const count = cell?.count ?? 0;
  const estimates = view.data.projects.some((p) => p.features.estimates);

  if (collapsed)
    return (
      <button
        type="button"
        data-testid="board-column"
        data-group={meta.key}
        aria-label={meta.label}
        aria-expanded={false}
        onClick={() => props.onCollapse(false)}
        className="flex w-10 shrink-0 flex-col items-center gap-2 self-stretch rounded-md bg-kanban-column py-3"
      >
        <GroupGlyph meta={meta} />
        <span className="text-xs text-muted-foreground tabular-nums">
          {count}
        </span>
        <span className="text-sm font-medium [writing-mode:vertical-rl]">
          {meta.label}
        </span>
      </button>
    );

  return (
    <section
      ref={setNodeRef}
      data-testid="board-column"
      data-group={meta.key}
      aria-label={meta.label}
      className={cn(
        "group/column flex max-h-full w-[348px] shrink-0 flex-col rounded-md bg-kanban-column p-2",
        isOver && !blocked && "ring-2 ring-ring/50",
      )}
    >
      <header className="mb-2 flex h-7 items-center gap-2 ps-1">
        <GroupGlyph meta={meta} />
        <h3 className="truncate text-sm font-medium">{meta.label}</h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          {count}
        </span>
        {estimates && cell?.estimateSum != null && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {t("views.board.estimate", { sum: cell.estimateSum })}
          </span>
        )}
        <div className="ms-auto flex items-center opacity-0 group-hover/column:opacity-100 focus-within:opacity-100">
          {view.canEdit && meta.droppable && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("views.board.newIssue")}
              onClick={() => view.newIssueIn(meta.key)}
            >
              <Plus />
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("views.board.columnMenu")}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {props.lane === null && (
                <DropdownMenuItem onSelect={() => props.onCollapse(true)}>
                  {t("views.board.collapse")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={props.onHide}>
                {t("views.board.hide")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  view.selection.set([
                    ...view.selection.ids,
                    ...(cell?.rows ?? []).map((r) => r.id),
                  ])
                }
              >
                {t("views.board.selectAll")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      {props.dragging && blocked && sameColumn && (
        <p className="px-1 pb-2 text-xs text-muted-foreground">
          {t("views.board.sortedBy", {
            field: t(`views.order.${display.ordering.field}`),
          })}
        </p>
      )}
      <CardList cell={cell} cellKey={id} limit={props.lane !== null} />
    </section>
  );
}

function CardList(props: {
  cell: LoadedGroup | undefined;
  cellKey: string;
  limit: boolean;
}) {
  const view = useView();
  const parent = useRef<HTMLDivElement>(null);
  const rows = props.cell?.rows ?? [];
  // TanStack Virtual returns fresh functions each render; nothing here is memoized on them.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parent.current,
    estimateSize: () => 112,
    getItemKey: (index) => rows[index].id,
    gap: 8,
    overscan: 6,
  });
  const cell = props.cell;
  const remaining = cell ? cell.count - rows.length : 0;
  const onScroll = () => {
    const el = parent.current;
    if (!el || !cell?.hasMore || props.limit) return;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 400)
      void view.list.loadMore(cell.key, cell.subKey);
  };
  return (
    <div
      ref={parent}
      onScroll={onScroll}
      className="min-h-12 flex-1 overflow-y-auto"
    >
      <div
        className="relative w-full"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map((item) => (
          <div
            key={rows[item.index].id}
            data-index={item.index}
            ref={virtualizer.measureElement}
            className="absolute inset-x-0"
            style={{ transform: `translateY(${item.start}px)` }}
          >
            <Card row={rows[item.index]} cellKey={props.cellKey} />
          </div>
        ))}
      </div>
      {props.limit && cell?.hasMore && remaining > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 w-full"
          onClick={() => void view.list.loadMore(cell.key, cell.subKey)}
        >
          {t("views.board.showMore", { count: Math.min(20, remaining) })}
        </Button>
      )}
    </div>
  );
}

function Card(props: { row: IssueRow; cellKey: string }) {
  const view = useView();
  const { row } = props;
  const draggable = useDraggable({ id: row.id, disabled: !view.canEdit });
  const droppable = useDroppable({
    id: `card:${props.cellKey}:${row.id}`,
    data: { cell: props.cellKey, before: row.id },
  });
  const selected = view.selection.ids.has(row.id);
  const focused = view.selection.focused === row.id;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={(node) => {
            draggable.setNodeRef(node);
            droppable.setNodeRef(node);
          }}
          {...draggable.listeners}
          {...draggable.attributes}
          role="button"
          tabIndex={0}
          data-testid="issue-card"
          data-issue={row.key ?? row.id}
          aria-selected={selected}
          aria-label={`${row.key ?? ""} ${row.title}`}
          onClick={(event) => {
            view.selection.setFocused(row.id);
            if (!view.selection.click(row, event)) view.openIssue(row);
          }}
          onAuxClick={(event) => {
            if (event.button === 1) view.openIssue(row, "tab");
          }}
          onFocus={() => view.selection.setFocused(row.id)}
          onKeyDown={(event) => {
            if (event.key === "Enter") view.openIssue(row);
          }}
          className={cn(
            "rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            draggable.isDragging && "opacity-40",
            droppable.isOver && "shadow-[0_-2px_0_0_var(--ring)]",
            focused && "ring-1 ring-ring/40",
          )}
        >
          <CardBody row={row} selected={selected} />
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <IssueMenuItems row={row} kind="context" />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function CardBody(props: { row: IssueRow; selected?: boolean }) {
  const view = useView();
  const { row } = props;
  const properties = view.display.board.properties;
  const { today } = viewerClock();
  const now = new Date();
  const project = projectById(view.data, row.projectId);
  const agents =
    has(properties, "agent") && rowSessions(view.data, row).length > 0;
  return (
    <article
      className={cn(
        "flex flex-col gap-2 rounded-md p-3 transition-colors duration-[120ms]",
        props.selected
          ? "bg-kanban-card-selected"
          : row.blocked
            ? "bg-kanban-card-blocked hover:bg-kanban-card-blocked-hover"
            : "bg-kanban-card hover:bg-kanban-card-hover",
      )}
    >
      <div className="flex items-center gap-1.5">
        {has(properties, "source") && <SourceMark row={row} />}
        {has(properties, "key") && (
          <KeyWithAncestors row={row} data={view.data} />
        )}
        {agents && (
          <span className="ms-auto flex min-w-0">
            <RowAgentMark row={row} data={view.data} />
          </span>
        )}
        {has(properties, "priority") && (
          <span className={cn(!agents && "ms-auto")}>
            <PriorityMark row={row} />
          </span>
        )}
      </div>
      <p className="line-clamp-2 text-sm leading-snug">
        <Hits text={row.title} query={view.search} />
      </p>
      <NestedChildren parent={row} />
      <RelationLines row={row} kinds={BOARD_RELATIONS} />
      <div className="flex min-h-[22px] flex-wrap items-center gap-1">
        {has(properties, "project") && <Pill>{project?.key}</Pill>}
        {has(properties, "statusAge") && <StatusAgePill row={row} now={now} />}
        {has(properties, "startDate") && row.startDate && (
          <DuePill date={row.startDate} today={today} icon="start" />
        )}
        {has(properties, "dueDate") && row.dueDate && (
          <DuePill date={row.dueDate} today={today} />
        )}
        {has(properties, "labels") && <LabelPills row={row} data={view.data} />}
        {has(properties, "estimate") && row.estimate != null && (
          <Pill>{row.estimate}</Pill>
        )}
        {has(properties, "subIssueProgress") && !view.tree.nested && (
          <SubIssueProgress row={row} />
        )}
        {has(properties, "pullRequests") && <PullRequestPills row={row} />}
        {has(properties, "comments") && row.commentCount > 0 && (
          <Pill>{t("views.card.comments", { count: row.commentCount })}</Pill>
        )}
      </div>
      <div className="flex items-center gap-2">
        <UpdatedLine row={row} now={now} />
        <span className="ms-auto flex items-center">
          {has(properties, "assignees") && (
            <Avatars row={row} data={view.data} />
          )}
        </span>
      </div>
    </article>
  );
}
