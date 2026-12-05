// The ticket menu of 06 "Context menu": the same items in a right-click menu
// and behind a card's "…" button. On a selection it acts on every selected
// ticket and leaves out the single-ticket items.
import { Check } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "../../components/ui/context-menu.js";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "../../components/ui/dropdown-menu.js";
import { PriorityIcon, StatusIcon } from "./marks.js";
import type { TicketRow } from "../../lib/index-api.js";
import { t } from "../../strings/index.js";
import type { BulkChange } from "./model/edits.js";
import { PRIORITIES, statusesInScope } from "./model/groups.js";
import { canWrite, memberName, projectById } from "./model/workspace.js";
import { copyText, copyToClipboard, type CopyKind } from "./actions/copy.js";
import { isGitHubLinked } from "./actions/move-plan.js";
import { useView } from "./view-context.js";
import { resolveDay } from "./model/filters.js";
import { viewerClock } from "./model/query.js";
import { offeredCycles, utcDay } from "../cycles/model.js";
import { InitiativePicker } from "../initiatives/initiative-picker.js";

type Parts = {
  Item: ComponentType<{
    onSelect?: (e: Event) => void;
    children: ReactNode;
    variant?: "default" | "destructive";
    disabled?: boolean;
    title?: string;
  }>;
  Separator: ComponentType;
  Sub: ComponentType<{ children: ReactNode }>;
  SubTrigger: ComponentType<{ children: ReactNode }>;
  SubContent: ComponentType<{ children: ReactNode }>;
};

const contextParts: Parts = {
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
};
const dropdownParts: Parts = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
};

export function TicketMenuItems(props: {
  row: TicketRow;
  kind: "context" | "dropdown";
}) {
  const view = useView();
  const { Item, Separator, Sub, SubTrigger, SubContent } =
    props.kind === "context" ? contextParts : dropdownParts;
  const { data } = view;
  const selected =
    view.selection.ids.has(props.row.id) && view.selection.ids.size > 1;
  const rows = selected
    ? [...view.selection.ids]
        .map((id) => view.rowOf(id))
        .filter((r): r is TicketRow => !!r)
    : [props.row];
  const single = !selected;
  const writer = canWrite(data.role);
  const workspaceScope = view.scope.kind === "workspace";
  const change = (c: BulkChange) => void view.bulk(rows, c);
  const copy = (kind: CopyKind) =>
    void copyToClipboard(
      copyText(kind, kind === "id" ? rows : [props.row], data),
    );
  const project = projectById(data, props.row.projectId);
  const labels = workspaceScope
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
    : (project?.labels ?? []).map((l) => ({ value: l.id, label: l }));
  const today = viewerClock().today;
  const sameProject = rows.every((r) => r.projectId === props.row.projectId);

  return (
    <>
      {single && (
        <>
          <Item onSelect={() => view.openTicket(props.row)}>
            {t("views.menu.open")}
          </Item>
          <Item onSelect={() => view.openTicket(props.row, "page")}>
            {t("views.menu.openPage")}
          </Item>
          <Item onSelect={() => view.openTicket(props.row, "tab")}>
            {t("views.menu.openTab")}
          </Item>
          <Separator />
        </>
      )}
      {writer && (
        <>
          <Sub>
            <SubTrigger>{t("views.menu.status")}</SubTrigger>
            <SubContent>
              {statusesInScope(data, view.scope).map(({ value, status }) => (
                <Item
                  key={value}
                  onSelect={() => change({ kind: "status", value })}
                >
                  <StatusIcon category={status.category} color={status.color} />
                  {status.name}
                </Item>
              ))}
            </SubContent>
          </Sub>
          <Sub>
            <SubTrigger>{t("views.menu.priority")}</SubTrigger>
            <SubContent>
              {PRIORITIES.map((priority) => (
                <Item
                  key={priority}
                  onSelect={() => change({ kind: "priority", value: priority })}
                >
                  <PriorityIcon priority={priority} />
                  {t(`priority.${priority}`)}
                </Item>
              ))}
            </SubContent>
          </Sub>
          <Sub>
            <SubTrigger>{t("views.menu.assignees")}</SubTrigger>
            <SubContent>
              {data.members.map((member) => {
                const all = rows.every((r) =>
                  r.assignees.some((a) => a.address === member.address),
                );
                return (
                  <Item
                    key={member.address}
                    onSelect={() =>
                      change({
                        kind: all ? "removeAssignee" : "addAssignee",
                        value: member.address,
                      })
                    }
                  >
                    <Check className={all ? "" : "invisible"} />
                    {memberName(member, member.address)}
                  </Item>
                );
              })}
            </SubContent>
          </Sub>
          {data.viewer && (
            <Item
              onSelect={() =>
                change({ kind: "addAssignee", value: data.viewer! })
              }
            >
              {t("views.menu.assignToMe")}
            </Item>
          )}
          {labels.length > 0 && (
            <Sub>
              <SubTrigger>{t("views.menu.labels")}</SubTrigger>
              <SubContent>
                {labels.map(({ value, label }) => {
                  const all = rows.every((r) =>
                    projectById(data, r.projectId)?.labels.some(
                      (l) =>
                        r.labelIds.includes(l.id) &&
                        (workspaceScope
                          ? `name:${l.name.toLowerCase()}` === value
                          : l.id === value),
                    ),
                  );
                  return (
                    <Item
                      key={value}
                      onSelect={() =>
                        change({
                          kind: all ? "removeLabel" : "addLabel",
                          value,
                        })
                      }
                    >
                      <span
                        aria-hidden
                        className="size-1.5 rounded-full"
                        style={{ background: label.color }}
                      />
                      {label.name}
                    </Item>
                  );
                })}
              </SubContent>
            </Sub>
          )}
          {project?.features.cycles && sameProject && (
            <Sub>
              <SubTrigger>{t("views.menu.cycle")}</SubTrigger>
              <SubContent>
                <Item onSelect={() => change({ kind: "cycle", value: null })}>
                  {t("views.value.noCycle")}
                </Item>
                {offeredCycles(project.cycles, utcDay(new Date())).map(
                  (cycle) => (
                    <Item
                      key={cycle.id}
                      onSelect={() =>
                        change({ kind: "cycle", value: cycle.id })
                      }
                    >
                      {cycle.name}
                    </Item>
                  ),
                )}
              </SubContent>
            </Sub>
          )}
          {project?.features.initiatives && (
            <InitiativePicker
              workspaceId={data.workspaceId}
              projectId={props.row.projectId}
              value={single ? (props.row.initiativeId ?? null) : null}
              onChange={(initiativeId) =>
                change({ kind: "initiative", value: initiativeId })
              }
            />
          )}
          <Sub>
            <SubTrigger>{t("views.menu.dueDate")}</SubTrigger>
            <SubContent>
              <Item onSelect={() => change({ kind: "dueDate", value: today })}>
                {t("views.date.today")}
              </Item>
              <Item
                onSelect={() =>
                  change({
                    kind: "dueDate",
                    value: resolveDay("today+1", today),
                  })
                }
              >
                {t("views.date.tomorrow")}
              </Item>
              <Item
                onSelect={() =>
                  change({
                    kind: "dueDate",
                    value: resolveDay("today+7", today),
                  })
                }
              >
                {t("views.date.nextWeek")}
              </Item>
              <Item onSelect={() => change({ kind: "dueDate", value: null })}>
                {t("views.date.clear")}
              </Item>
            </SubContent>
          </Sub>
          <Separator />
        </>
      )}
      <Sub>
        <SubTrigger>{t("views.menu.copy")}</SubTrigger>
        <SubContent>
          <Item onSelect={() => copy("id")}>{t("views.menu.copyId")}</Item>
          {single && (
            <>
              <Item onSelect={() => copy("link")}>
                {t("views.menu.copyLink")}
              </Item>
              <Item onSelect={() => copy("title")}>
                {t("views.menu.copyTitle")}
              </Item>
              <Item onSelect={() => copy("branch")}>
                {t("views.menu.copyBranch")}
              </Item>
              <Item onSelect={() => copy("prompt")}>
                {t("views.menu.copyPrompt")}
              </Item>
            </>
          )}
        </SubContent>
      </Sub>
      {data.viewer && (
        <>
          <Item
            onSelect={() => change({ kind: "watch", address: data.viewer! })}
          >
            {t("views.menu.watch")}
          </Item>
          <Item
            onSelect={() => change({ kind: "unwatch", address: data.viewer! })}
          >
            {t("views.menu.unwatch")}
          </Item>
        </>
      )}
      {writer && (
        <>
          <Separator />
          <Item
            disabled={single && isGitHubLinked(props.row)}
            title={
              single && isGitHubLinked(props.row)
                ? t("views.move.linkedOne")
                : undefined
            }
            onSelect={() => view.ticketDialog("move", rows)}
          >
            {t("views.move.menu")}
          </Item>
          {rows.some((r) => !r.archivedAt) ? (
            <Item onSelect={() => change({ kind: "archive" })}>
              {t("views.menu.archive")}
            </Item>
          ) : (
            <Item onSelect={() => change({ kind: "restore" })}>
              {t("views.menu.restore")}
            </Item>
          )}
          {rows.some((r) => !isGitHubLinked(r)) && (
            <Item
              variant="destructive"
              onSelect={() => view.ticketDialog("delete", rows)}
            >
              {t("views.deleteTickets.menu")}
            </Item>
          )}
        </>
      )}
    </>
  );
}
