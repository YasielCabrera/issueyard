// The bulk action bar of 06 "Selection and bulk edit": count, Status,
// Priority, Assignees, Labels, Due date, Move to project, Archive or
// Restore, Delete, Copy IDs, ×. Cycle and Initiative join in M5.
import { Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { PriorityIcon, StatusIcon } from "./marks.js";
import type { TicketRow } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import type { BulkChange } from "./model/edits.js";
import { resolveDay } from "./model/filters.js";
import { PRIORITIES, statusesInScope } from "./model/groups.js";
import { viewerClock } from "./model/query.js";
import { offeredCycles, utcDay } from "../cycles/model.js";
import { InitiativePicker } from "../initiatives/initiative-picker.js";
import {
  canWrite,
  memberName,
  projectById,
  ticketKey,
} from "./model/workspace.js";
import { isGitHubLinked } from "./actions/move-plan.js";
import { MATCHING_LIMIT } from "./actions/select-matching.js";
import { useView } from "./view-context.js";

function Menu(props: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          {props.label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" className="max-h-80 w-56">
        {props.children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function BulkBar(props: {
  progress: { done: number; total: number } | null;
}) {
  const view = useView();
  const { data } = view;
  const rows = [...view.selection.ids]
    .map((id) => view.rowOf(id))
    .filter((r): r is TicketRow => !!r);
  if (rows.length === 0) return null;
  const { count } = view.matching;
  const more =
    count === null
      ? view.groups.some((g) => g.hasMore)
      : count > view.order.length && rows.length < count;
  const writer = canWrite(data.role);
  const change = (c: BulkChange) => void view.bulk(rows, c);
  const workspaceScope = view.scope.kind === "workspace";
  const labelChoices = workspaceScope
    ? [
        ...new Map(
          data.projects
            .flatMap((p) => p.labels)
            .map((l) => [l.name.toLowerCase(), l]),
        ).values(),
      ].map((l) => ({
        value: `name:${l.name.toLowerCase()}`,
        label: l,
      }))
    : (
        projectById(data, (view.scope as { projectId: string }).projectId)
          ?.labels ?? []
      ).map((l) => ({ value: l.id, label: l }));
  const labelState = (value: string) => {
    const on = rows.filter((r) =>
      projectById(data, r.projectId)?.labels.some(
        (l) =>
          r.labelIds.includes(l.id) &&
          (workspaceScope
            ? `name:${l.name.toLowerCase()}` === value
            : l.id === value),
      ),
    ).length;
    return on === rows.length ? "all" : on === 0 ? "none" : "some";
  };
  const { today } = viewerClock();
  const sameProject = rows.every((r) => r.projectId === rows[0].projectId);
  const scopeProject =
    view.scope.kind === "project"
      ? projectById(data, view.scope.projectId)
      : undefined;
  return (
    <div
      role="toolbar"
      aria-label={t("views.bulk.label")}
      data-testid="bulk-bar"
      className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-lg bg-popover p-1.5 ps-3 text-sm elevation-overlay"
    >
      <span className="me-1 tabular-nums">
        {t("views.bulk.count", { count: rows.length })}
      </span>
      {more && (
        <Button
          variant="ghost"
          size="sm"
          disabled={view.matching.busy}
          onClick={view.matching.selectAll}
        >
          {count === null
            ? t("views.bulk.selectMatchingAll")
            : t("views.bulk.selectMatching", {
                count: Math.min(count, MATCHING_LIMIT),
              })}
        </Button>
      )}
      {writer && (
        <>
          <Menu label={t("views.menu.status")}>
            {statusesInScope(data, view.scope).map(({ value, status }) => (
              <DropdownMenuItem
                key={value}
                onSelect={() => change({ kind: "status", value })}
              >
                <StatusIcon category={status.category} color={status.color} />
                {status.name}
              </DropdownMenuItem>
            ))}
          </Menu>
          <Menu label={t("views.menu.priority")}>
            {PRIORITIES.map((p) => (
              <DropdownMenuItem
                key={p}
                onSelect={() => change({ kind: "priority", value: p })}
              >
                <PriorityIcon priority={p} />
                {t(`priority.${p}`)}
              </DropdownMenuItem>
            ))}
          </Menu>
          <Menu label={t("views.menu.assignees")}>
            {data.members.map((m) => {
              const all = rows.every((r) =>
                r.assignees.some((a) => a.address === m.address),
              );
              return (
                <DropdownMenuItem
                  key={m.address}
                  onSelect={() =>
                    change({
                      kind: all ? "removeAssignee" : "addAssignee",
                      value: m.address,
                    })
                  }
                >
                  <Check className={cn(!all && "invisible")} />
                  {memberName(m, m.address)}
                </DropdownMenuItem>
              );
            })}
          </Menu>
          {labelChoices.length > 0 && (
            <Menu label={t("views.menu.labels")}>
              {labelChoices.map(({ value, label }) => {
                const state = labelState(value);
                return (
                  <DropdownMenuItem
                    key={value}
                    data-state-label={state}
                    onSelect={() =>
                      change({
                        kind: state === "all" ? "removeLabel" : "addLabel",
                        value,
                      })
                    }
                  >
                    <span aria-hidden className="w-3 text-center text-xs">
                      {state === "all" ? (
                        <Check className="size-3" />
                      ) : state === "some" ? (
                        "–"
                      ) : (
                        ""
                      )}
                    </span>
                    <span
                      aria-hidden
                      className="size-1.5 rounded-full"
                      style={{ background: label.color }}
                    />
                    {label.name}
                  </DropdownMenuItem>
                );
              })}
            </Menu>
          )}
          {scopeProject?.features.cycles && sameProject && (
            <Menu label={t("views.menu.cycle")}>
              <DropdownMenuItem
                onSelect={() => change({ kind: "cycle", value: null })}
              >
                {t("views.value.noCycle")}
              </DropdownMenuItem>
              {offeredCycles(scopeProject.cycles, utcDay(new Date())).map(
                (cycle) => (
                  <DropdownMenuItem
                    key={cycle.id}
                    onSelect={() => change({ kind: "cycle", value: cycle.id })}
                  >
                    {cycle.name}
                  </DropdownMenuItem>
                ),
              )}
            </Menu>
          )}
          {scopeProject?.features.initiatives && (
            <InitiativePicker
              workspaceId={data.workspaceId}
              projectId={scopeProject.id}
              value={null}
              onChange={(initiativeId) =>
                change({ kind: "initiative", value: initiativeId })
              }
            />
          )}
          <Menu label={t("views.menu.dueDate")}>
            <DropdownMenuItem
              onSelect={() => change({ kind: "dueDate", value: today })}
            >
              {t("views.date.today")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                change({ kind: "dueDate", value: resolveDay("today+1", today) })
              }
            >
              {t("views.date.tomorrow")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                change({ kind: "dueDate", value: resolveDay("today+7", today) })
              }
            >
              {t("views.date.nextWeek")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => change({ kind: "dueDate", value: null })}
            >
              {t("views.date.clear")}
            </DropdownMenuItem>
          </Menu>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => view.ticketDialog("move", rows)}
          >
            {t("views.move.menu")}
          </Button>
          {rows.some((r) => !r.archivedAt) ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => change({ kind: "archive" })}
            >
              {t("views.menu.archive")}
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => change({ kind: "restore" })}
            >
              {t("views.menu.restore")}
            </Button>
          )}
          {rows.some((r) => !isGitHubLinked(r)) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => view.ticketDialog("delete", rows)}
            >
              {t("views.deleteTickets.menu")}
            </Button>
          )}
        </>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          void navigator.clipboard
            ?.writeText(rows.map((r) => ticketKey(r, data)).join(", "))
            .catch(() => undefined);
          toast(t("views.menu.copied"));
        }}
      >
        {t("views.bulk.copyIds")}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("views.bulk.clear")}
        onClick={view.selection.clear}
      >
        <X />
      </Button>
      {props.progress && props.progress.total > 50 && (
        <progress
          aria-label={t("views.bulk.progress")}
          value={props.progress.done}
          max={props.progress.total}
          className="absolute inset-x-3 -bottom-1 h-1 accent-primary"
        />
      )}
    </div>
  );
}
