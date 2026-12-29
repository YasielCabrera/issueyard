import { useDriveSession } from "../lib/drive-context.js";
// The palette's Issue actions and Recent sections (06 "Command palette").
// Actions act on the open view's selection, else the issue open in its
// panel; "…" actions open a second list in place.
import { Check, Clock } from "lucide-react";
import { useEffect, useState } from "react";
import { CommandGroup, CommandItem } from "../components/ui/command.js";
import type { IssueRow } from "../lib/index-api.js";
import { useIndexApi } from "../lib/use-index-api.js";
import type { ActionTarget } from "../screens/views/actions/action-target.js";
import { isGitHubLinked } from "../screens/views/actions/move-plan.js";
import {
  copyText,
  copyToClipboard,
  type CopyKind,
} from "../screens/views/actions/copy.js";
import { PriorityIcon, StatusIcon } from "../screens/views/marks.js";
import type { BulkChange } from "../screens/views/model/edits.js";
import { resolveDay } from "../screens/views/model/filters.js";
import { PRIORITIES, statusesInScope } from "../screens/views/model/groups.js";
import { viewerClock } from "../screens/views/model/query.js";
import {
  canWrite,
  memberName,
  projectById,
  issueKey,
  type ViewsWorkspace,
} from "../screens/views/model/workspace.js";
import { useRecentIssues } from "../lib/account.js";
import { t } from "../strings/index.js";

export type ActionPage = "status" | "priority" | "assignee" | "label" | "due";

export function IssueActions(props: {
  target: ActionTarget;
  onPage: (page: ActionPage) => void;
  close: () => void;
}) {
  const { target } = props;
  const { data, rows } = target;
  const drive = useDriveSession();
  const writer = canWrite(data.role);
  const single = rows.length === 1;
  const run = (change: BulkChange) => {
    props.close();
    void target.bulk(rows, change);
  };
  const copy = (kind: CopyKind) => {
    props.close();
    void copyToClipboard(copyText(kind, rows, data, drive));
  };
  const item = (label: string, onSelect: () => void) => (
    <CommandItem key={label} value={label} onSelect={onSelect}>
      {label}
    </CommandItem>
  );
  return (
    <CommandGroup
      heading={t("palette.issueActions", {
        target: single
          ? issueKey(rows[0], data)
          : t("views.bulk.count", { count: rows.length }),
      })}
    >
      {writer && (
        <>
          {item(t("palette.action.status"), () => props.onPage("status"))}
          {item(t("palette.action.priority"), () => props.onPage("priority"))}
          {item(t("palette.action.assignee"), () => props.onPage("assignee"))}
          {data.viewer &&
            item(t("views.menu.assignToMe"), () =>
              run({ kind: "addAssignee", value: data.viewer! }),
            )}
          {item(t("palette.action.label"), () => props.onPage("label"))}
          {item(t("palette.action.due"), () => props.onPage("due"))}
          {item(t("views.move.menu"), () => {
            props.close();
            target.dialog("move", rows);
          })}
        </>
      )}
      {item(t("palette.action.copyId"), () => copy("id"))}
      {single && (
        <>
          {item(t("palette.action.copyLink"), () => copy("link"))}
          {item(t("palette.action.copyPrompt"), () => copy("prompt"))}
        </>
      )}
      {data.viewer &&
        item(t("views.menu.watch"), () =>
          run({ kind: "watch", address: data.viewer! }),
        )}
      {writer && (
        <>
          {item(t("views.menu.archive"), () => run({ kind: "archive" }))}
          {rows.some((r) => !isGitHubLinked(r)) &&
            item(t("views.deleteIssues.menu"), () => {
              props.close();
              target.dialog("delete", rows);
            })}
        </>
      )}
    </CommandGroup>
  );
}

/** The second list of a "…" action: the values to pick from. */
export function IssueActionPage(props: {
  target: ActionTarget;
  page: ActionPage;
  close: () => void;
}) {
  const { target } = props;
  const { data, rows, scope } = target;
  const run = (change: BulkChange) => {
    props.close();
    void target.bulk(rows, change);
  };
  const today = viewerClock().today;
  const heading = t(`palette.action.${props.page}`);
  switch (props.page) {
    case "status":
      return (
        <CommandGroup heading={heading}>
          {statusesInScope(data, scope).map(({ value, status }) => (
            <CommandItem
              key={value}
              value={status.name}
              onSelect={() => run({ kind: "status", value })}
            >
              <StatusIcon category={status.category} color={status.color} />
              {status.name}
            </CommandItem>
          ))}
        </CommandGroup>
      );
    case "priority":
      return (
        <CommandGroup heading={heading}>
          {PRIORITIES.map((p) => (
            <CommandItem
              key={p}
              value={t(`priority.${p}`)}
              onSelect={() => run({ kind: "priority", value: p })}
            >
              <PriorityIcon priority={p} />
              {t(`priority.${p}`)}
            </CommandItem>
          ))}
        </CommandGroup>
      );
    case "assignee":
      return (
        <CommandGroup heading={heading}>
          {data.members.map((m) => {
            const all = rows.every((r) =>
              r.assignees.some((a) => a.address === m.address),
            );
            return (
              <CommandItem
                key={m.address}
                value={memberName(m, m.address)}
                onSelect={() =>
                  run({
                    kind: all ? "removeAssignee" : "addAssignee",
                    value: m.address,
                  })
                }
              >
                <Check className={all ? "" : "invisible"} />
                {memberName(m, m.address)}
              </CommandItem>
            );
          })}
        </CommandGroup>
      );
    case "label":
      return (
        <CommandGroup heading={heading}>
          {labelChoices(target).map(({ value, name, color }) => (
            <CommandItem
              key={value}
              value={name}
              onSelect={() => run({ kind: "addLabel", value })}
            >
              <span
                aria-hidden
                className="size-1.5 rounded-full"
                style={{ background: color }}
              />
              {name}
            </CommandItem>
          ))}
        </CommandGroup>
      );
    case "due":
      return (
        <CommandGroup heading={heading}>
          {(
            [
              ["views.date.today", today],
              ["views.date.tomorrow", resolveDay("today+1", today)],
              ["views.date.nextWeek", resolveDay("today+7", today)],
              ["views.date.clear", null],
            ] as const
          ).map(([label, value]) => (
            <CommandItem
              key={label}
              value={t(label)}
              onSelect={() => run({ kind: "dueDate", value })}
            >
              {t(label)}
            </CommandItem>
          ))}
        </CommandGroup>
      );
  }
}

/** Labels by id in project scope, by lowercased name across projects otherwise. */
function labelChoices(target: ActionTarget) {
  const { data, scope } = target;
  if (scope.kind === "project")
    return (projectById(data, scope.projectId)?.labels ?? []).map((l) => ({
      value: l.id,
      name: l.name,
      color: l.color,
    }));
  const byName = new Map(
    data.projects
      .flatMap((p) => p.labels)
      .map((l) => [l.name.toLowerCase(), l]),
  );
  return [...byName].map(([name, l]) => ({
    value: `name:${name}`,
    name: l.name,
    color: l.color,
  }));
}

/** The last 10 issues opened (`recentIssues`), shown on an empty input. */
export function RecentIssues(props: {
  data: ViewsWorkspace;
  onOpen: (row: IssueRow) => void;
}) {
  const index = useIndexApi();
  const recent = useRecentIssues(props.data.workspaceId);
  const ids = recent.map((r) => r.id).join(",");
  const [rows, setRows] = useState<{ ids: string; rows: IssueRow[] }>();
  useEffect(() => {
    if (!index || !ids) return;
    let live = true;
    void index
      .issuesByIds({
        workspaceId: props.data.workspaceId,
        ids: ids.split(","),
      })
      .catch(() => [])
      .then((found) => live && setRows({ ids, rows: found }));
    return () => {
      live = false;
    };
  }, [index, ids, props.data.workspaceId]);
  if (!rows || rows.ids !== ids) return null;
  const byId = new Map(rows.rows.map((r) => [r.id, r]));
  const shown = recent
    .map((r) => byId.get(r.id))
    .filter((r): r is IssueRow => !!r);
  if (shown.length === 0) return null;
  return (
    <CommandGroup heading={t("palette.recent")}>
      {shown.map((row) => (
        <CommandItem
          key={row.id}
          value={`recent ${row.id} ${row.key ?? ""} ${row.title}`}
          onSelect={() => props.onOpen(row)}
        >
          <Clock />
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {issueKey(row, props.data)}
          </span>
          <span className="truncate">{row.title}</span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
