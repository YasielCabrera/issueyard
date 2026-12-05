// The Progress tab of an initiative (09 "Initiative detail"): ticket counts
// by status category, one row per linked project, the time frame meter, the
// burn-up chart and the 20 latest activity rows of its tickets.
import { AppLink, paths } from "../../lib/links.js";
import { cn } from "../../lib/utils.js";
import { formatRelative, t } from "../../strings/index.js";
import { BurnupChart } from "../dashboards/burnup-chart.js";
import type { ViewsWorkspace } from "../views/model/workspace.js";
import { memberName } from "../views/model/workspace.js";
import {
  useInitiativeRead,
  useInitiativesApi,
  type Health,
  type InitiativeDetailData,
  type InitiativeRow,
  type Progress,
} from "./api.js";
import { progressPercent, progressShare } from "./model.js";

const METER: Record<Health, string> = {
  ON_TRACK: "bg-health-on-track",
  AT_RISK: "bg-health-at-risk",
  OFF_TRACK: "bg-health-off-track",
};

const ACTIVITY = 20;

function segments(progress: Progress) {
  const finished = progress.completed;
  const started = Math.max(0, progress.started - progress.completed);
  const canceled = progress.canceled;
  const open = Math.max(0, progress.total - finished - started - canceled);
  return [
    ["initiatives.progress.completedBar", finished, "bg-foreground"],
    ["initiatives.progress.startedBar", started, "bg-foreground/50"],
    ["initiatives.progress.openBar", open, "bg-foreground/20"],
    ["initiatives.progress.canceledBar", canceled, "bg-muted-foreground/30"],
  ] as const;
}

export function InitiativeProgress(props: {
  workspaceId: string;
  initiativeId: string;
  row: InitiativeRow | null;
  byProject: InitiativeDetailData["byProject"];
  data: ViewsWorkspace;
  now?: Date;
}) {
  const { row, data } = props;
  const api = useInitiativesApi();
  const feed = useInitiativeRead(
    api,
    props.workspaceId,
    `activity:${props.initiativeId}`,
    (a) => a.activity(props.workspaceId, props.initiativeId, ACTIVITY),
  );
  const progress = row?.progress;
  const total = progress?.total ?? 0;
  return (
    <div className="flex flex-col gap-6" data-tab="progress">
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">
          {t("initiatives.progress.byCategory")}
        </h2>
        {progress && total > 0 ? (
          <>
            <div
              className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
              role="img"
              aria-label={t("initiatives.progress.total", { total })}
            >
              {segments(progress).map(([key, count, color]) =>
                count > 0 ? (
                  <div
                    key={key}
                    className={color}
                    style={{ width: `${(count / total) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {segments(progress).map(([key, count]) => (
                <li key={key}>{t(key, { count })}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t("initiatives.progress.total", { total: 0 })}
          </p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">
          {t("initiatives.progress.byProject")}
        </h2>
        {props.byProject.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t("initiatives.progress.noProjects")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {props.byProject.map((entry) => {
              const project = data.projects.find(
                (p) => p.id === entry.projectId,
              );
              const percent = progressPercent(entry.progress);
              return (
                <li
                  key={entry.projectId}
                  className="flex items-center gap-3 text-sm"
                  data-project={entry.projectId}
                >
                  <span className="w-40 truncate">
                    {project?.name ?? entry.projectId}
                  </span>
                  <div className="h-1.5 w-32 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-foreground/70"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {t("initiatives.progress.percent", { percent })}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t("initiatives.progress.projectRow", {
                      completed: entry.progress.completed,
                      open: entry.progress.total - entry.progress.canceled,
                    })}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">
          {t("initiatives.progress.timeline")}
        </h2>
        {row && row.elapsed !== null ? (
          <TimelineMeter row={row} />
        ) : (
          <p className="text-xs text-muted-foreground">
            {t("initiatives.progress.noTimeline")}
          </p>
        )}
      </section>

      <BurnupChart
        workspaceId={props.workspaceId}
        source={{ kind: "INITIATIVE", initiativeId: props.initiativeId }}
        measure="COUNT"
      />

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">
          {t("initiatives.progress.activity")}
        </h2>
        {feed.status !== "ready" || feed.data.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t("initiatives.progress.noActivity")}
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-sm" data-activity>
            {feed.data.slice(0, ACTIVITY).map((item) => {
              const address = item.actor.address ?? "";
              const who =
                item.actor.label ??
                memberName(
                  data.members.find((m) => m.address === address.toLowerCase()),
                  address,
                );
              return (
                <li key={item.id} className="flex items-baseline gap-2">
                  <span className="font-medium">{who}</span>
                  <span className="text-muted-foreground">
                    {t(
                      item.family === "COMMENT"
                        ? "initiatives.progress.activityComment"
                        : "initiatives.progress.activityStatus",
                    )}
                  </span>
                  <AppLink
                    href={paths.ticket(
                      data.slug,
                      item.ticketKey ?? item.ticketId,
                    )}
                    className="min-w-0 truncate hover:underline"
                  >
                    {item.ticketKey ? `${item.ticketKey} ` : ""}
                    {item.ticketTitle}
                  </AppLink>
                  <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                    {formatRelative(item.at, props.now)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function TimelineMeter(props: { row: InitiativeRow }) {
  const { row } = props;
  const elapsed = Math.round((row.elapsed ?? 0) * 100);
  const done = Math.round(progressShare(row.progress) * 100);
  return (
    <div className="flex flex-col gap-1.5" data-meter>
      <div
        className="relative h-2 w-full overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={t("initiatives.progress.timelineCaption", { elapsed })}
      >
        <div
          data-meter-fill
          className={cn(
            "h-full",
            row.health ? METER[row.health] : "bg-foreground/50",
          )}
          style={{ width: `${done}%` }}
        />
        <div
          className="absolute inset-y-0 w-px bg-foreground"
          style={{ left: `${elapsed}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {t("initiatives.progress.timelineCaption", { elapsed })}
      </p>
    </div>
  );
}
