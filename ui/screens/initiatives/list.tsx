import { NeedsServer } from "../../embedded/needs-server.js";
import { useRouterState } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { useCallback, useMemo, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { Identicon } from "../../components/identicon.js";
import { PriorityIcon } from "../../components/priority-icon.js";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "../../components/ui/avatar.js";
import { Button } from "../../components/ui/button.js";
import {
  usePreferenceQueue,
  usePreferenceSessionKey,
  usePreferenceState,
  useSetPreference,
} from "../../lib/account.js";
import { AppLink, paths, useGo } from "../../lib/links.js";
import { cn } from "../../lib/utils.js";
import { EmptyState } from "../../shell/empty-state.js";
import { t } from "../../strings/index.js";
import { useViewsWorkspace } from "../views/data/use-workspace.js";
import {
  canWrite,
  memberName,
  type MemberInfo,
  type ViewsWorkspace,
} from "../views/model/workspace.js";
import {
  useInitiativeRead,
  useInitiativesApi,
  type InitiativePage,
  type InitiativeRow,
  type InitiativeSort,
} from "./api.js";
import { HealthBadge } from "./health-badge.js";
import {
  countOf,
  isTab,
  openingTab,
  orderedTabs,
  progressPercent,
  tabStatuses,
  targetOverdue,
  type Tab,
} from "./model.js";
import { openNewInitiative } from "./new-initiative-host.js";
import { StarButton, useInitiativeStar } from "./star.js";

const PAGE = 50;

const COLUMNS: {
  sort: InitiativeSort | null;
  label: Parameters<typeof t>[0];
}[] = [
  { sort: "TITLE", label: "initiatives.col.name" },
  { sort: "PRIORITY", label: "initiatives.col.priority" },
  { sort: "OWNER", label: "initiatives.col.owner" },
  { sort: null, label: "initiatives.col.projects" },
  { sort: "TARGET", label: "initiatives.col.target" },
  { sort: "PROGRESS", label: "initiatives.col.progress" },
  { sort: "HEALTH", label: "initiatives.col.health" },
];

/** This session's last tab per workspace, read before the account's copy lands. */
const sessionTabs = new Map<string, Tab>();

export const resetInitiativesSession = () => sessionTabs.clear();

function useLocationSearch() {
  return useRouterState({
    select: (s) => s.location.search as Record<string, unknown>,
  });
}

/** The tab to show: the URL's, else the last used in this workspace, else the first non-empty. */
function useOpenedTab(
  workspaceId: string,
  projectId: string | undefined,
  explicit: unknown,
) {
  const api = useInitiativesApi();
  const account = usePreferenceState();
  const sessionKey = usePreferenceSessionKey(workspaceId);
  const last =
    sessionTabs.get(sessionKey) ??
    (account.status === "ready"
      ? (
          account.preferences["initiatives.lastTab"] as
            | Record<string, unknown>
            | undefined
        )?.[workspaceId]
      : undefined);
  const settled = isTab(explicit) || isTab(last);
  const counts = useInitiativeRead(
    api,
    workspaceId,
    `counts:${projectId ?? ""}`,
    (a) => a.list({ workspaceId, projectId, first: 1 }),
  );
  if (isTab(explicit)) return explicit;
  if (account.status === "loading" && !isTab(last)) return null;
  if (settled) return openingTab({ explicit, last, counts: [] });
  if (counts.status !== "ready")
    return counts.status === "error" ? "all" : null;
  return openingTab({ explicit, last, counts: counts.data.statusCounts });
}

export function InitiativesList(props: { projectId?: string }) {
  const data = useViewsWorkspace();
  if (!data) return null;
  return <Loaded data={data} projectId={props.projectId} />;
}

function Loaded(props: { data: ViewsWorkspace; projectId?: string }) {
  const { data, projectId } = props;
  const api = useInitiativesApi();
  const go = useGo();
  const location = useRouterState({ select: (s) => s.location });
  const search = useLocationSearch();
  const account = usePreferenceState();
  const setPreference = useSetPreference();
  const queue = usePreferenceQueue();
  const sessionKey = usePreferenceSessionKey(data.workspaceId);
  const tab = useOpenedTab(data.workspaceId, projectId, search.status);
  const [sort, setSort] = useState<{
    sort: InitiativeSort;
    direction: "ASC" | "DESC";
  }>({ sort: "PRIORITY", direction: "ASC" });
  const savedOrder =
    account.status === "ready"
      ? (
          account.preferences["initiatives.tabOrder"] as
            | Record<string, unknown[]>
            | undefined
        )?.[data.workspaceId]
      : undefined;
  const tabs = useMemo(() => orderedTabs(savedOrder), [savedOrder]);

  const key = `${tab}|${sort.sort}|${sort.direction}|${projectId ?? ""}`;
  const page = useInitiativeRead(api, data.workspaceId, key, (a) =>
    tab
      ? a.list({
          workspaceId: data.workspaceId,
          projectId,
          status: tabStatuses(tab),
          sort: sort.sort,
          direction: sort.direction,
          first: PAGE,
        })
      : Promise.resolve(null),
  );
  const [more, setMore] = useState<
    { key: string; base: InitiativePage; page: InitiativePage }[]
  >([]);
  const first = page.status === "ready" ? page.data : null;
  const tail = more
    .filter((m) => m.key === key && m.base === first)
    .map((m) => m.page);
  const rows = first ? [...first.rows, ...tail.flatMap((p) => p.rows)] : [];
  const last = tail.at(-1) ?? first;
  const [loadingMore, setLoadingMore] = useState(false);
  const loadMore = async () => {
    if (!api || !first || !last?.endCursor || !tab || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await api.list({
        workspaceId: data.workspaceId,
        projectId,
        status: tabStatuses(tab),
        sort: sort.sort,
        direction: sort.direction,
        first: PAGE,
        after: last.endCursor,
      });
      setMore((m) => [...m, { key, base: first, page: next }]);
    } catch {
      toast.error(t("initiatives.loadError"));
    } finally {
      setLoadingMore(false);
    }
  };

  const select = useCallback(
    (next: Tab) => {
      const url = new URL(
        `${location.pathname}${location.searchStr}`,
        "http://x",
      );
      url.searchParams.set("status", next);
      go(`${url.pathname}${url.search}`, { replace: true });
      sessionTabs.set(sessionKey, next);
      queue(`initiatives.lastTab:${data.workspaceId}`, () =>
        setPreference({
          key: "initiatives.lastTab",
          scope: data.workspaceId,
          value: next,
        }),
      );
    },
    [
      go,
      location.pathname,
      location.searchStr,
      setPreference,
      queue,
      sessionKey,
      data.workspaceId,
    ],
  );
  const reorder = (from: Tab, to: Tab) => {
    if (from === to) return;
    const next = tabs.filter((x) => x !== from);
    next.splice(next.indexOf(to), 0, from);
    void setPreference({
      key: "initiatives.tabOrder",
      scope: data.workspaceId,
      value: next,
    });
  };

  const counts = first?.statusCounts ?? [];
  const canCreate = canWrite(data.role);
  const sortBy = (column: InitiativeSort) =>
    setSort((s) =>
      s.sort === column
        ? { sort: column, direction: s.direction === "ASC" ? "DESC" : "ASC" }
        : { sort: column, direction: "ASC" },
    );
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="flex h-full min-h-0 flex-col" data-screen="initiatives">
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <div
          role="tablist"
          aria-label={t("initiatives.tabs.label")}
          className="flex items-center gap-1"
        >
          {tabs.map((name) => (
            <TabButton
              key={name}
              name={name}
              selected={tab === name}
              count={first ? countOf(counts, name) : null}
              onSelect={() => select(name)}
              onDrop={(from) => reorder(from, name)}
            />
          ))}
        </div>
        <div className="flex-1" />
        {canCreate && (
          <Button size="sm" onClick={() => openNewInitiative({ projectId })}>
            <Plus aria-hidden />
            {t("initiatives.new")}
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {page.status === "error" ? (
          <EmptyState
            art="error"
            title={t("initiatives.loadError")}
            description=""
            action={
              <Button size="sm" variant="outline" onClick={page.retry}>
                {t("initiatives.retry")}
              </Button>
            }
          />
        ) : !first ? (
          <NeedsServer>
            <p className="p-4 text-sm text-muted-foreground" role="status">
              {t("initiatives.loading")}
            </p>
          </NeedsServer>
        ) : rows.length === 0 ? (
          <EmptyState
            art={tab === "all" && !projectId ? "initiatives" : "search"}
            title={t(
              tab === "all" && !projectId
                ? "initiatives.empty.title"
                : "initiatives.empty.filtered",
            )}
            description={t("initiatives.empty.body")}
            action={
              canCreate ? (
                <Button
                  size="sm"
                  onClick={() => openNewInitiative({ projectId })}
                >
                  {t("initiatives.new")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                {COLUMNS.map((column, index) => {
                  const columnSort = column.sort;
                  return (
                    <th
                      key={column.label}
                      scope="col"
                      aria-sort={
                        columnSort && sort.sort === columnSort
                          ? sort.direction === "ASC"
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                      className={cn(
                        "py-2 text-start font-normal",
                        index === 0 ? "px-4" : "px-2",
                      )}
                    >
                      {columnSort ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-sm hover:text-foreground"
                          aria-label={t("initiatives.sort", {
                            column: t(column.label),
                          })}
                          onClick={() => sortBy(columnSort)}
                        >
                          {t(column.label)}
                          {sort.sort === columnSort &&
                            (sort.direction === "ASC" ? (
                              <ArrowUp aria-hidden className="size-3" />
                            ) : (
                              <ArrowDown aria-hidden className="size-3" />
                            ))}
                        </button>
                      ) : (
                        t(column.label)
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Item key={row.id} row={row} data={data} today={today} />
              ))}
            </tbody>
          </table>
        )}
        {last?.hasMore && (
          <div className="flex justify-center p-3">
            <Button
              size="sm"
              variant="ghost"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {t("initiatives.loadMore")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function TabButton(props: {
  name: Tab;
  selected: boolean;
  count: number | null;
  onSelect: () => void;
  onDrop: (from: Tab) => void;
}) {
  const label = t(`initiatives.tab.${props.name}`);
  return (
    <button
      type="button"
      role="tab"
      aria-selected={props.selected}
      draggable
      data-tab={props.name}
      onClick={props.onSelect}
      onDragStart={(event: DragEvent) =>
        event.dataTransfer.setData("text/plain", props.name)
      }
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const from = event.dataTransfer.getData("text/plain");
        if (isTab(from)) props.onDrop(from);
      }}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-sm px-2 text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
        props.selected && "bg-muted text-foreground",
      )}
    >
      {label}
      {props.count !== null && (
        <span className="tabular-nums text-muted-foreground">
          {props.count}
        </span>
      )}
    </button>
  );
}

function Item(props: {
  row: InitiativeRow;
  data: ViewsWorkspace;
  today: string;
}) {
  const { row, data } = props;
  const star = useInitiativeStar(data.workspaceId, row.id);
  const projects = row.projectIds
    .map((id) => data.projects.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => !!p);
  const owner = row.ownerAddress
    ? data.members.find((m) => m.address === row.ownerAddress?.toLowerCase())
    : undefined;
  const percent = progressPercent(row.progress);
  return (
    <tr className="border-b hover:bg-accent/40" data-initiative={row.id}>
      <td className="px-4 py-2">
        <div className="flex items-center gap-1">
          <AppLink
            href={`${paths.workspace(data.slug)}/initiatives/${row.id}`}
            className="min-w-0 truncate font-medium hover:underline"
          >
            {row.title}
          </AppLink>
          <StarButton
            starred={star.starred}
            onToggle={() => void star.toggle()}
          />
        </div>
      </td>
      <td className="px-2 py-2">
        <PriorityIcon
          priority={row.priority}
          label={t(`priority.${row.priority}`)}
        />
      </td>
      <td className="px-2 py-2">
        {row.ownerAddress ? (
          <OwnerChip member={owner} address={row.ownerAddress} />
        ) : (
          <span className="text-muted-foreground">
            {t("initiatives.owner.none")}
          </span>
        )}
      </td>
      <td className="px-2 py-2">
        <div className="flex items-center gap-1">
          {projects.slice(0, 3).map((project) => (
            <span
              key={project.id}
              title={project.name}
              className="rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium"
            >
              {project.key}
            </span>
          ))}
          {projects.length > 3 && (
            <span className="text-xs text-muted-foreground">
              {t("initiatives.projects.more", { count: projects.length - 3 })}
            </span>
          )}
        </div>
      </td>
      <td
        className={cn(
          "px-2 py-2 tabular-nums",
          targetOverdue(row, props.today) && "text-destructive-text",
          !row.targetDate && "text-muted-foreground",
        )}
        data-overdue={targetOverdue(row, props.today) || undefined}
      >
        {row.targetDate ?? t("initiatives.target.none")}
      </td>
      <td className="px-2 py-2">
        <div className="flex items-center gap-2">
          <div
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t("initiatives.progress.label", { percent })}
            className="h-1.5 w-20 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-foreground/70"
              style={{ width: `${percent}%` }}
            />
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {t("initiatives.progress.percent", { percent })}
          </span>
        </div>
      </td>
      <td className="px-2 py-2">
        <HealthBadge row={row} />
      </td>
    </tr>
  );
}

export function OwnerChip(props: {
  member: MemberInfo | undefined;
  address: string;
}) {
  const name = memberName(props.member, props.address);
  return (
    <span className="inline-flex items-center gap-1.5">
      <OwnerAvatar member={props.member} address={props.address} />
      <span className="truncate">{name}</span>
    </span>
  );
}

export function OwnerAvatar(props: {
  member: MemberInfo | undefined;
  address: string;
}) {
  return (
    <Avatar size="sm">
      {props.member?.avatarUrl && (
        <AvatarImage src={props.member.avatarUrl} alt="" />
      )}
      <AvatarFallback className="bg-transparent">
        <Identicon seed={props.address} size={24} />
      </AvatarFallback>
    </Avatar>
  );
}
