// `github_sync_health` (11 "Widget catalog"): per bound repository its mode,
// last sync, last error, open GitHub issues and issues with conflicts. Mode and last
// error come from the project documents this device holds; the last sync and
// open GitHub issues from the github-sync status route when the owner answers, else
// as of the last error change; conflicts from `githubConflictCounts`.
import { CircleAlert } from "lucide-react";
import { useMemo } from "react";
import { GitHubMark } from "../../components/github-mark.js";
import { Badge } from "../../components/ui/badge.js";
import { useGitHubApi, type RepositoryStatus } from "../../lib/github-api.js";
import { syncFailure } from "../../lib/sync-failure.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { formatRelative, t, type MessageKey } from "../../strings/index.js";
import { useDashboardsApi } from "./api.js";
import { StateView } from "./state-view.js";
import { useWidgetData } from "./use-widget-data.js";
import { HeaderNote } from "./widget-frame.js";
import { keyOf, type WidgetProps } from "./widgets/shared.js";

type Row = {
  projectId: string;
  projectName: string;
  repositoryId: string;
  repo: string;
  mode: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  openGitHubIssues: number | null;
  linked: number;
  conflicts: number;
};

export function GitHubSyncHealthWidget(props: WidgetProps) {
  const { values, context } = props;
  const api = useDashboardsApi();
  const github = useGitHubApi();
  const workspace = useOptionalWorkspace();
  const projectIds = values.projectIds as string[];
  const wanted = useMemo(
    () => (context.projectId ? [context.projectId] : projectIds),
    [context.projectId, projectIds],
  );
  const projects = useMemo(
    () =>
      (workspace?.projects ?? []).filter(
        (project) => wanted.length === 0 || wanted.includes(project.header.id),
      ),
    [workspace, wanted],
  );
  const { state, retry } = useWidgetData<{
    counts: Awaited<
      ReturnType<NonNullable<typeof api>["githubConflictCounts"]>
    >;
    live: RepositoryStatus[] | null;
  }>(
    api
      ? async () => ({
          counts: await api.githubConflictCounts(
            context.workspaceId,
            wanted.length ? wanted : null,
          ),
          live:
            (await github?.status(context.workspaceId).then(
              (status) => status.repositories,
              () => null,
            )) ?? null,
        })
      : undefined,
    {
      key: keyOf(context, wanted),
      workspaceId: context.workspaceId,
      signal: props.signal,
    },
  );
  return (
    <StateView state={state} retry={retry} shape="list">
      {({ counts, live }) => {
        const rows: Row[] = projects.flatMap((project) =>
          project.state.global.repositories.map((repository) => {
            const stored = project.state.global.syncStatus.find(
              (status) => status.repositoryId === repository.id,
            );
            const running = live?.find((s) => s.repositoryId === repository.id);
            const name = `${repository.owner}/${repository.name}`;
            const count = counts.find(
              (c) =>
                c.projectId === project.header.id &&
                c.githubRepo.toLowerCase() === name.toLowerCase(),
            );
            return {
              projectId: project.header.id,
              projectName: project.state.global.name ?? "",
              repositoryId: repository.id,
              repo: name,
              mode: repository.syncMode,
              lastSyncedAt: running
                ? running.lastSyncedAt
                : (stored?.lastSyncedAt ?? null),
              lastError: stored?.lastError ?? running?.error ?? null,
              openGitHubIssues: running
                ? running.openGitHubIssueCount
                : (stored?.openGitHubIssueCount ?? null),
              linked: count?.linked ?? 0,
              conflicts: count?.conflicts ?? 0,
            };
          }),
        );
        if (rows.length === 0)
          return (
            <p className="text-sm text-muted-foreground">
              {t("dashboards.github.empty")}
            </p>
          );
        return (
          <>
            <HeaderNote>
              {t("dashboards.context.repositories", { count: rows.length })}
            </HeaderNote>
            <ul className="-mx-1.5 flex min-h-0 flex-1 flex-col overflow-auto text-sm">
              {rows.map((row) => (
                <li
                  key={row.repositoryId}
                  data-repository={row.repo}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-1.5 py-1.5 not-first:border-t not-first:border-border/60"
                >
                  <span className="flex min-w-0 items-center gap-2 font-medium">
                    <GitHubMark className="size-4 shrink-0" />
                    <span className="truncate" title={row.repo}>
                      {row.repo}
                    </span>
                    {context.projectId === null && (
                      <span className="truncate text-xs font-normal text-muted-foreground">
                        {row.projectName}
                      </span>
                    )}
                  </span>
                  <Badge variant="secondary" className="font-normal">
                    {t(`dashboards.github.mode.${row.mode}` as MessageKey)}
                  </Badge>
                  <span className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 ps-6 text-xs text-muted-foreground">
                    {row.lastError && (
                      <span className="inline-flex min-w-0 items-center gap-1 text-destructive">
                        <CircleAlert
                          className="size-3.5 shrink-0"
                          aria-hidden
                        />
                        <span className="truncate">
                          {syncFailure(row.lastError).title}
                        </span>
                      </span>
                    )}
                    <span>
                      {row.lastSyncedAt
                        ? t("dashboards.github.synced", {
                            time: formatRelative(row.lastSyncedAt),
                          })
                        : t("dashboards.github.never")}
                    </span>
                    {row.openGitHubIssues !== null && (
                      <span>
                        {t("dashboards.github.open", {
                          count: row.openGitHubIssues,
                        })}
                      </span>
                    )}
                    <span className={row.conflicts ? "text-foreground" : ""}>
                      {row.conflicts
                        ? t("dashboards.github.conflictCount", {
                            count: row.conflicts,
                          })
                        : t("dashboards.github.noConflicts")}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        );
      }}
    </StateView>
  );
}
