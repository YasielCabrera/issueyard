// Empty and loading states of 06 "Empty and loading states".
import { useMemo, useEffect, useState, type ReactNode } from "react";
import { useDefaultDrivesUrl } from "@powerhousedao/reactor-browser";
import { Button } from "../../components/ui/button.js";
import { paths, useGo } from "../../lib/links.js";
import { filterRows, localRows } from "../../lib/drive-session.js";
import { useRecentIssues } from "../../lib/recent-issues.js";
import { useServiceOrigin } from "../../lib/use-index-api.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { Skeleton } from "../../components/ui/skeleton.js";
import { Spot, type SpotName } from "../../shell/art.js";
import { t } from "../../strings/index.js";
import type { ListStatus } from "./data/use-issue-list.js";

function Empty(props: {
  art: SpotName;
  title: string;
  body?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center"
    >
      <Spot name={props.art} size="lg" className="mb-1" />
      <p className="text-sm font-medium">{props.title}</p>
      {props.body && (
        <p className="text-xs text-muted-foreground">{props.body}</p>
      )}
      <div className="mt-2 flex gap-2">{props.action}</div>
      {props.children}
    </div>
  );
}

/** The index is out of reach: the connection message, and the issues opened recently, which open from the local reactor. */
function Offline({
  projectId,
  search,
}: {
  projectId?: string;
  search: string;
}) {
  const data = useOptionalWorkspace();
  const go = useGo();
  const recent = useRecentIssues(data?.workspace.header.id);
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState(search);
  const [limit, setLimit] = useState(60);
  const rows = useMemo(
    () => (data ? localRows(data.issues, data.projects) : []),
    [data],
  );
  const statuses = useMemo(
    () =>
      data?.projects
        .filter((p) => !projectId || p.header.id === projectId)
        .flatMap((p) =>
          p.state.global.statuses.map((s) => ({
            id: s.id,
            label: projectId ? s.name : p.state.global.key + " · " + s.name,
          })),
        ) ?? [],
    [data, projectId],
  );
  const matches = useMemo(
    () => filterRows(rows, query, projectId ?? "", status),
    [rows, query, projectId, status],
  );
  const origin = useServiceOrigin();
  const drivesUrl = useDefaultDrivesUrl();
  // A Connect default can label an outage but never receives a token here.
  let host = t("offline.host.fallback");
  try {
    if (origin || drivesUrl) host = new URL(origin ?? drivesUrl!).host;
  } catch {
    /* retain the fallback */
  }
  return (
    <Empty
      art="offline"
      title={t("views.state.offline", { host })}
      body={t("views.state.offlineBody")}
    >
      {data && recent.length > 0 && (
        <section
          aria-label={t("offline.recent.title")}
          data-slot="recent-issues"
          className="mt-3 flex flex-col items-center gap-1 text-sm"
        >
          <h2 className="text-xs font-medium text-muted-foreground">
            {t("offline.recent.title")}
          </h2>
          {recent
            .filter((item) =>
              rows.some(
                (row) =>
                  row.id === item.id &&
                  (!projectId || projectId === row.projectId),
              ),
            )
            .map((issue) => (
              <Button
                key={issue.id}
                size="sm"
                variant="link"
                onClick={() => go(paths.issue(data.slug, issue.key))}
              >
                {issue.key} {issue.title}
              </Button>
            ))}
        </section>
      )}
      {data && (
        <section
          className="mt-4 flex max-h-[50vh] w-full max-w-2xl flex-col gap-2 overflow-auto px-4 text-start"
          aria-label={t("views.local.title")}
        >
          <div className="flex flex-wrap gap-2">
            <input
              type="search"
              value={query}
              aria-label={t("views.local.search")}
              placeholder={t("views.local.search")}
              className="min-w-0 flex-1 rounded-md border px-3 py-2 text-sm"
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(60);
              }}
            />
            <select
              aria-label={t("views.local.status")}
              className="rounded-md border bg-background p-2 text-sm"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setLimit(60);
              }}
            >
              <option value="">{t("views.local.status")}</option>
              {statuses.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <h2 className="text-sm font-medium">
            {t("views.local.title")} · {matches.length}
          </h2>
          {matches.slice(0, limit).map((row) => (
            <Button
              variant="ghost"
              className="justify-start"
              key={row.id}
              onClick={() => go(paths.issue(data.slug, row.key))}
            >
              <span className="text-muted-foreground">{row.key}</span>
              <span className="truncate">{row.title}</span>
            </Button>
          ))}
          {matches.length > limit && (
            <Button variant="outline" onClick={() => setLimit((n) => n + 60)}>
              {t("views.local.more")}
            </Button>
          )}
        </section>
      )}
    </Empty>
  );
}

function Loading() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 150);
    return () => clearTimeout(timer);
  }, []);
  if (!show) return null;
  return (
    <div aria-label={t("views.state.loading")} className="flex gap-3 p-4">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="flex w-[348px] flex-col gap-2 rounded-md bg-kanban-column p-2"
        >
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ))}
    </div>
  );
}

export function ListState(props: {
  status: ListStatus;
  projectId?: string;
  empty: boolean;
  filtered: boolean;
  search: string;
  myIssuesEmpty?: "assigned" | "created" | "agent";
  onClear: () => void;
  onDiscard?: () => void;
  onRetry: () => void;
  onSearchAll?: () => void;
  children: ReactNode;
}) {
  const { status } = props;
  if (status.kind === "offline")
    return <Offline search={props.search} projectId={props.projectId} />;
  if (status.kind === "error") {
    if (status.code === "LIMIT_EXCEEDED")
      return <Empty art="search" title={t("views.state.tooManyGroups")} />;
    return (
      <Empty
        art="error"
        title={t("views.state.error")}
        action={
          <Button size="sm" onClick={props.onRetry}>
            {t("views.state.retry")}
          </Button>
        }
      />
    );
  }
  if (status.kind === "loading") return <Loading />;
  if (props.empty && props.search)
    return (
      <Empty
        art="search"
        title={t("views.state.noSearch", { term: props.search })}
        action={
          props.onSearchAll && (
            <Button size="sm" variant="outline" onClick={props.onSearchAll}>
              {t("views.state.searchAll")}
            </Button>
          )
        }
      />
    );
  if (props.empty && props.myIssuesEmpty)
    return (
      <Empty art="rest" title={t(`views.state.my.${props.myIssuesEmpty}`)} />
    );
  if (props.empty && props.filtered)
    return (
      <Empty
        art="search"
        title={t("views.state.noMatch")}
        action={
          <>
            <Button size="sm" onClick={props.onClear}>
              {t("views.filter.clear")}
            </Button>
            {props.onDiscard && (
              <Button size="sm" variant="outline" onClick={props.onDiscard}>
                {t("views.edit.discard")}
              </Button>
            )}
          </>
        }
      />
    );
  return <>{props.children}</>;
}
