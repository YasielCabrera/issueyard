import { Check, Clock, Ellipsis, ListFilter, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Failure } from "../../components/failure.js";
import { Identicon } from "../../components/identicon.js";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { NeedsServer } from "../../embedded/needs-server.js";
import { explained } from "../../lib/errors.js";
import { paths, useGo } from "../../lib/links.js";
import { useReconnect } from "../../lib/reconnect.js";
import { cn } from "../../lib/utils.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { EmptyState } from "../../shell/empty-state.js";
import { formatDateTime, formatRelative, t } from "../../strings/index.js";
import { planPathSegment } from "../plan/model.js";
import {
  useInboxApi,
  type InboxFilter,
  type InboxItem,
  type NotificationType,
  type NotifierStatus,
} from "./api.js";
import { recordCount, useKnownCounts } from "./counts.js";
import { InboxDetail } from "./detail.js";
import { actorName, field, lineOf } from "./format.js";
import { isDefaultFilter, loadInbox, saveInbox } from "./offline-cache.js";
import { NOTIFICATION_TYPE_KEYS } from "./types.js";
import { PromptBanner } from "./prompt-banner.js";
import { SnoozeMenu } from "./snooze-menu.js";

const TYPES = NOTIFICATION_TYPE_KEYS;

/** The item's own page: its issue or plan, or the repository settings of a sync error. */
function pageOf(item: InboxItem, slug: string): string | undefined {
  if (item.issueKey && item.planId)
    return paths.plan(
      slug,
      item.issueKey,
      planPathSegment(item.planNumber, item.planId),
    );
  if (item.issueKey) return paths.issue(slug, item.issueKey);
  if (item.type === "SYNC_ERROR" && item.projectKey)
    return paths.projectSettings(slug, item.projectKey, "repositories");
  return undefined;
}

const isTyping = (target: EventTarget | null) =>
  !!(target as HTMLElement | null)?.closest?.(
    "input, textarea, [contenteditable], [role=dialog]",
  );

/** The inbox page (11 "Inbox", 12 §5.7): the list, and the detail of the selected item. */
export function InboxPage(props: {
  /** `?item=` of the URL. */
  selected: string | undefined;
  onSelect: (id: string | undefined) => void;
  now?: () => Date;
}) {
  const api = useInboxApi();
  const data = useWorkspace();
  const go = useGo();
  const workspaceId = data.workspace.header.id;
  const counts = useKnownCounts()[workspaceId];
  const [filter, setFilter] = useState<InboxFilter>({
    includeRead: true,
    includeSnoozed: false,
  });
  const [rows, setRows] = useState<InboxItem[]>([]);
  const [cursor, setCursor] = useState<{ after: string | null; more: boolean }>(
    { after: null, more: false },
  );
  const [status, setStatus] = useState<
    "loading" | "ready" | ReturnType<typeof explained>
  >("loading");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [fetched, setFetched] = useState<InboxItem | null>(null);
  const [paused, setPaused] = useState<NotifierStatus | null>(null);
  const [offline, setOffline] = useState(false);
  const [snoozing, setSnoozing] = useState(false);
  const anchor = useRef<string | null>(null);
  const now = props.now ?? (() => new Date());
  const source = useMemo(
    () => ({
      members: data.workspace.state.global.members,
      projects: data.projects,
    }),
    [data.workspace, data.projects],
  );

  const me = data.me ?? "";
  const load = useCallback(
    async (after: string | null) => {
      if (!api) return;
      try {
        const page = await api.inbox({ workspaceId, filter, first: 50, after });
        setRows((held) => (after ? [...held, ...page.rows] : page.rows));
        setCursor({ after: page.endCursor, more: page.hasMore });
        setOffline(false);
        setStatus("ready");
        if (!after && isDefaultFilter(filter))
          void saveInbox(me, workspaceId, page, new Date());
      } catch (error) {
        if ((error as { code?: string }).code !== "NETWORK")
          return setStatus(explained(error, t("inbox.error.text")));
        const cached = await loadInbox(me, workspaceId);
        setRows(cached?.rows ?? []);
        setCursor({ after: null, more: false });
        setOffline(true);
        setStatus("ready");
      }
    },
    [api, workspaceId, filter, me],
  );
  const reloadKey = `${counts?.unread}|${counts?.newestCreatedAt}`;
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    void load(null);
  }, [load, reloadKey]);

  const retryLoad = useCallback(() => void load(null), [load]);
  useReconnect(offline, retryLoad);

  const loadStatus = useCallback(async () => {
    if (!api) return;
    try {
      setPaused(await api.status(workspaceId));
    } catch {
      setPaused(null);
    }
  }, [api, workspaceId]);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    void loadStatus();
  }, [loadStatus, reloadKey]);

  const writer = offline ? undefined : api;

  const refreshCount = useCallback(async () => {
    if (api) recordCount(workspaceId, await api.count(workspaceId));
  }, [api, workspaceId]);

  const act = useCallback(
    async (run: () => Promise<unknown>) => {
      try {
        await run();
      } finally {
        await load(null);
        await refreshCount().catch(() => undefined);
      }
    },
    [load, refreshCount],
  );

  const inRows = rows.some((row) => row.id === props.selected);
  useEffect(() => {
    if (!api || !props.selected || status !== "ready" || inRows) return;
    let current = true;
    api.item(workspaceId, props.selected).then(
      (found) => current && setFetched(found),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, workspaceId, props.selected, status, inRows]);
  const selected =
    rows.find((row) => row.id === props.selected) ??
    (fetched && fetched.id === props.selected ? fetched : undefined);
  const markedFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      !writer ||
      !selected ||
      selected.readAt ||
      markedFor.current === selected.id
    )
      return;
    markedFor.current = selected.id;
    void act(() => writer.setRead(workspaceId, [selected.id], true));
  }, [writer, selected, workspaceId, act]);

  const ids = (item?: InboxItem) =>
    item && !picked.has(item.id) ? [item.id] : [...picked];
  const setRead = (list: string[], read: boolean) =>
    writer && act(() => writer.setRead(workspaceId, list, read));
  const remove = (list: string[]) =>
    writer && act(() => writer.remove(workspaceId, list));
  const snooze = (list: string[], until: Date | null) =>
    writer &&
    act(() =>
      writer.snooze(workspaceId, list, until ? until.toISOString() : null),
    );

  const click = (item: InboxItem, event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey) {
      const next = new Set(picked);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      setPicked(next);
      anchor.current = item.id;
    } else if (event.shiftKey && anchor.current) {
      const a = rows.findIndex((r) => r.id === anchor.current);
      const b = rows.findIndex((r) => r.id === item.id);
      setPicked(
        new Set(
          rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.id),
        ),
      );
    } else {
      setPicked(new Set());
      anchor.current = item.id;
      props.onSelect(item.id);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event.target) || event.altKey) return;
      const at = rows.findIndex((r) => r.id === props.selected);
      const move = (to: number) => {
        const row = rows[Math.min(Math.max(to, 0), rows.length - 1)];
        if (row) props.onSelect(row.id);
        event.preventDefault();
      };
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        setPicked(new Set(rows.map((r) => r.id)));
        event.preventDefault();
      } else if (event.metaKey || event.ctrlKey) return;
      else if (event.key === "j" || event.key === "ArrowDown") move(at + 1);
      else if (event.key === "k" || event.key === "ArrowUp") move(at - 1);
      else if (selected && event.key === "u")
        void setRead(ids(selected), !selected.readAt);
      else if (selected && event.key === "Backspace")
        void remove(ids(selected));
      else if (selected && !offline && event.key === "h") {
        setSnoozing(true);
        event.preventDefault();
      } else if (
        selected &&
        event.key === "Enter" &&
        !(event.target as HTMLElement | null)?.closest?.("button, a")
      ) {
        const page = pageOf(selected, data.slug);
        if (page) go(page);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const toggleType = (type: NotificationType) => {
    const types = filter.types ?? [];
    const next = types.includes(type)
      ? types.filter((x) => x !== type)
      : [...types, type];
    setFilter({ ...filter, types: next.length ? next : undefined });
  };
  const multi = data.projects.length > 1;
  const unread = counts?.unread ?? rows.filter((r) => !r.readAt).length;

  return (
    <div data-slot="inbox-page" className="flex h-full min-h-0 flex-col">
      {paused?.paused && (
        <div
          data-slot="notifier-paused"
          className="border-b bg-muted px-3 py-2"
        >
          <Failure
            size="row"
            title={t("inbox.paused.title")}
            text={t("inbox.paused.text", { count: paused.count })}
            details={
              paused.error
                ? [
                    [t("failure.error"), paused.error],
                    [t("failure.time"), paused.at && formatDateTime(paused.at)],
                  ]
                : undefined
            }
            action={
              <Button
                size="xs"
                variant="outline"
                className="ms-5.5"
                disabled={offline}
                onClick={() =>
                  writer &&
                  void act(async () => {
                    await writer.retry(workspaceId);
                    await loadStatus();
                  })
                }
              >
                {t("inbox.paused.retry")}
              </Button>
            }
          />
        </div>
      )}
      {offline && (
        <p
          role="status"
          data-slot="inbox-offline"
          className="border-b bg-muted px-3 py-2 text-sm"
        >
          {t("inbox.offline")}
        </p>
      )}
      <PromptBanner />
      <div className="@container/inbox flex min-h-0 flex-1">
        <section
          aria-label={t("inbox.title")}
          className={cn(
            "flex min-h-0 w-full flex-col border-e md:@2xl/inbox:w-80 md:@5xl/inbox:w-96",
            selected && "max-md:hidden @max-2xl/inbox:hidden",
          )}
        >
          <header className="flex items-center gap-2 border-b px-3 py-2">
            <h1 className="flex-1 text-sm font-semibold">
              {t("inbox.title")}{" "}
              <span data-slot="inbox-unread" className="text-muted-foreground">
                {t("inbox.toolbar.unread", { count: unread })}
              </span>
            </h1>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("inbox.filter")}
                >
                  <ListFilter />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>{t("inbox.filter.type")}</DropdownMenuLabel>
                {TYPES.map((type) => (
                  <DropdownMenuCheckboxItem
                    key={type}
                    checked={filter.types?.includes(type) ?? false}
                    onSelect={(e) => {
                      e.preventDefault();
                      toggleType(type);
                    }}
                  >
                    {t(`notification.type.${type}`)}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem
                  checked={filter.includeRead}
                  onCheckedChange={(v) =>
                    setFilter({ ...filter, includeRead: !!v })
                  }
                >
                  {t("inbox.filter.showRead")}
                </DropdownMenuCheckboxItem>
                <DropdownMenuCheckboxItem
                  checked={filter.includeSnoozed}
                  onCheckedChange={(v) =>
                    setFilter({ ...filter, includeSnoozed: !!v })
                  }
                >
                  {t("inbox.filter.showSnoozed")}
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("inbox.more")}
                >
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={offline}
                  onSelect={() =>
                    writer &&
                    void act(() => writer.markAllRead(workspaceId, filter))
                  }
                >
                  {t("inbox.markAllRead")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={offline}
                  onSelect={() =>
                    writer &&
                    void act(() => writer.removeWhere(workspaceId, "READ"))
                  }
                >
                  {t("inbox.deleteRead")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={offline}
                  onSelect={() =>
                    writer &&
                    void act(() =>
                      writer.removeWhere(workspaceId, "COMPLETED_ISSUES"),
                    )
                  }
                >
                  {t("inbox.deleteCompleted")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>
          {picked.size > 0 && !offline && (
            <div
              role="toolbar"
              className="flex items-center gap-1 border-b px-3 py-1 text-sm"
            >
              <span className="flex-1">
                {t("inbox.bulk.selected", { count: picked.size })}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void setRead([...picked], true)}
              >
                {t("inbox.action.markRead")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void setRead([...picked], false)}
              >
                {t("inbox.action.markUnread")}
              </Button>
              <SnoozeMenu
                now={now}
                onSnooze={(until) => void snooze([...picked], until)}
              >
                <Button size="sm" variant="ghost">
                  {t("inbox.action.snooze")}
                </Button>
              </SnoozeMenu>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  void remove([...picked]);
                  setPicked(new Set());
                }}
              >
                {t("inbox.action.delete")}
              </Button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto" role="list">
            {status === "loading" && (
              <NeedsServer>
                <p className="p-4 text-sm text-muted-foreground">
                  {t("inbox.loading")}
                </p>
              </NeedsServer>
            )}
            {typeof status === "object" && (
              <div className="p-4">
                <Failure
                  title={t("inbox.error")}
                  {...status}
                  action={
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void load(null)}
                    >
                      {t("inbox.retry")}
                    </Button>
                  }
                />
              </div>
            )}
            {status === "ready" && rows.length === 0 && (
              <EmptyState
                art={offline ? "offline" : "done"}
                title={offline ? t("inbox.offline.none") : t("inbox.empty")}
                description={offline ? "" : t("inbox.empty.body")}
              />
            )}
            {rows.map((item) => (
              <Row
                key={item.id}
                item={item}
                selected={item.id === props.selected}
                picked={picked.has(item.id)}
                source={source}
                project={multi ? item.projectKey : null}
                readOnly={offline}
                now={now()}
                onClick={(e) => click(item, e)}
                onRead={() => void setRead(ids(item), !item.readAt)}
                onSnooze={(until) => void snooze(ids(item), until)}
                onDelete={() => void remove(ids(item))}
                clock={now}
              />
            ))}
            {cursor.more && (
              <Button
                variant="ghost"
                className="w-full"
                onClick={() => void load(cursor.after)}
              >
                {t("inbox.loading")}
              </Button>
            )}
          </div>
        </section>
        <section
          data-slot="inbox-detail"
          className={cn(
            "@container/pane min-w-0 flex-1 overflow-y-auto",
            !selected && "max-md:hidden @max-2xl/inbox:hidden",
          )}
        >
          {selected ? (
            <div className="flex h-full flex-col">
              <div className="flex items-center justify-between border-b px-3 py-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="md:@2xl/inbox:invisible"
                  onClick={() => props.onSelect(undefined)}
                >
                  {t("inbox.back")}
                </Button>
                <SnoozeMenu
                  now={now}
                  open={snoozing}
                  onOpenChange={setSnoozing}
                  onSnooze={(until) => void snooze(ids(selected), until)}
                >
                  <Button variant="ghost" size="sm" disabled={offline}>
                    <Clock aria-hidden /> {t("inbox.action.snooze")}
                  </Button>
                </SnoozeMenu>
              </div>
              <div className="min-h-0 flex-1">
                <InboxDetail item={selected} />
              </div>
            </div>
          ) : rows.length > 0 ? (
            <EmptyState
              art="mail"
              size="md"
              title={t("inbox.select.empty")}
              description=""
            />
          ) : (
            <p className="p-8 text-center text-sm text-muted-foreground">
              {t("inbox.select.empty")}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function Row(props: {
  item: InboxItem;
  selected: boolean;
  picked: boolean;
  source: Parameters<typeof lineOf>[1];
  project: string | null;
  now: Date;
  clock: () => Date;
  onClick: (event: React.MouseEvent) => void;
  onRead: () => void;
  onSnooze: (until: Date | null) => void;
  onDelete: () => void;
  readOnly: boolean;
}) {
  const { item } = props;
  const unread = !item.readAt;
  const snoozed = item.snoozedUntil && new Date(item.snoozedUntil) > props.now;
  const actor = actorName(item, props.source).actor;
  return (
    <div
      role="listitem"
      data-item={item.id}
      data-unread={unread || undefined}
      aria-selected={props.selected}
      onClick={props.onClick}
      className={cn(
        "group flex cursor-pointer items-start gap-2 border-b px-3 py-2 text-sm",
        props.selected && "bg-accent",
        props.picked && "bg-accent/60",
        !unread && "opacity-60",
      )}
    >
      <Checkbox
        aria-label={item.id}
        className="sr-only"
        checked={props.picked}
        tabIndex={-1}
      />
      {item.actor.kind === "HUMAN" && item.actor.address ? (
        <Identicon seed={item.actor.address} size={24} className="mt-0.5" />
      ) : (
        <span
          aria-hidden
          className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs"
        >
          {actor.slice(0, 1).toUpperCase()}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">
          {item.issueKey
            ? `${item.issueKey} ${item.issueTitle ?? ""}`
            : field(item.payload, "repository") || item.issueTitle || ""}
          {item.issueArchived && (
            <span className="ms-2 text-xs text-muted-foreground">
              {t("inbox.row.archived")}
            </span>
          )}
        </p>
        <p className="truncate text-muted-foreground">
          {lineOf(item, props.source)}
        </p>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          {props.project && (
            <span className="rounded bg-muted px-1">{props.project}</span>
          )}
          {snoozed ? (
            <span>
              <Clock aria-hidden className="inline size-3" />{" "}
              {t("inbox.row.snoozedUntil", {
                time: formatRelative(new Date(item.snoozedUntil!), props.now),
              })}
            </span>
          ) : (
            <span>{formatRelative(new Date(item.createdAt), props.now)}</span>
          )}
        </p>
      </div>
      {unread && (
        <span
          role="img"
          aria-label={t("inbox.row.unread")}
          className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"
        />
      )}
      <div
        className="hidden shrink-0 gap-0.5 group-hover:flex"
        onClick={(e) => e.stopPropagation()}
      >
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={
            unread ? t("inbox.action.markRead") : t("inbox.action.markUnread")
          }
          disabled={props.readOnly}
          onClick={props.onRead}
        >
          <Check />
        </Button>
        <SnoozeMenu now={props.clock} onSnooze={props.onSnooze}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("inbox.action.snooze")}
            disabled={props.readOnly}
          >
            <Clock />
          </Button>
        </SnoozeMenu>
        {snoozed && (
          <Button
            variant="ghost"
            size="sm"
            disabled={props.readOnly}
            onClick={() => props.onSnooze(null)}
          >
            {t("inbox.action.unsnooze")}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("inbox.action.delete")}
          disabled={props.readOnly}
          onClick={props.onDelete}
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}
