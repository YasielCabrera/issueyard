// `github_sync_health` (11 "Widget catalog"): per bound repository its mode,
// last sync, last error, open GitHub issues and tickets with conflicts. Mode and last
// error come from the project documents this device holds; the last sync and
// open GitHub issues from the github-sync status route when the owner answers, else
// as of the last error change; conflicts from `githubConflictCounts`.
import { useMemo } from "react";
import { useGitHubApi, type RepositoryStatus } from "../../lib/github-api.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { formatRelative, t } from "../../strings/index.js";
import { useDashboardsApi } from "./api.js";
import { StateView } from "./state-view.js";
import { useWidgetData } from "./use-widget-data.js";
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
    <StateView state={state} retry={retry}>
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
          <table className="w-full text-sm">
            <thead className="text-start text-xs text-muted-foreground">
              <tr>
                <th className="text-start font-normal">
                  {t("dashboards.github.repository")}
                </th>
                <th className="text-start font-normal">
                  {t("dashboards.github.mode")}
                </th>
                <th className="text-start font-normal">
                  {t("dashboards.github.lastSync")}
                </th>
                <th className="text-start font-normal">
                  {t("dashboards.github.issues")}
                </th>
                <th className="text-start font-normal">
                  {t("dashboards.github.conflicts")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.repositoryId} data-repository={row.repo}>
                  <td className="py-1">
                    <span>{row.repo}</span>
                    {context.projectId === null && (
                      <span className="ms-2 text-xs text-muted-foreground">
                        {row.projectName}
                      </span>
                    )}
                    {row.lastError && (
                      <span className="block text-xs text-destructive">
                        {row.lastError}
                      </span>
                    )}
                  </td>
                  <td>{t(`dashboards.github.mode.${row.mode}` as never)}</td>
                  <td>
                    {row.lastSyncedAt
                      ? formatRelative(row.lastSyncedAt)
                      : t("dashboards.github.never")}
                  </td>
                  <td className="tabular-nums">
                    {row.openGitHubIssues ?? "–"}
                  </td>
                  <td className="tabular-nums">
                    {row.conflicts} / {row.linked}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      }}
    </StateView>
  );
}
