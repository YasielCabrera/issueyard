// Small pieces a card and a row share: key, labels, avatars and meta pills
// (12 §5.1 "Card anatomy").
import {
  Calendar,
  CalendarClock,
  GitPullRequest,
  Hourglass,
} from "lucide-react";
import { GitHubMark } from "../../components/github-mark.js";
import { Identicon } from "../../components/identicon.js";
import type { ReactNode } from "react";
import { PriorityIcon, StatusIcon } from "./marks.js";
import type { TicketRow } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import { formatDate, formatRelative, t } from "../../strings/index.js";
import {
  memberName,
  projectById,
  ticketKey,
  type ViewsWorkspace,
} from "./model/workspace.js";

export function Pill(props: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={props.title}
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-sm bg-muted px-1.5 text-xs whitespace-nowrap text-muted-foreground [&_svg]:size-2.5",
        props.className,
      )}
    >
      {props.children}
    </span>
  );
}

export function TicketStatusIcon(props: {
  row: TicketRow;
  data: ViewsWorkspace;
}) {
  const status = projectById(props.data, props.row.projectId)?.statuses.find(
    (s) => s.id === props.row.statusId,
  );
  return (
    <StatusIcon
      category={props.row.statusCategory}
      color={status?.color ?? "var(--muted-foreground)"}
    />
  );
}

export function KeyWithAncestors(props: {
  row: TicketRow;
  data: ViewsWorkspace;
}) {
  const { row, data } = props;
  const provisional = !row.key;
  return (
    <span
      data-ticket-key={ticketKey(row, data)}
      className={cn("truncate text-xs tabular-nums text-muted-foreground")}
      title={provisional ? t("views.card.provisional") : undefined}
    >
      {row.parentChain.map((ancestor) => `${ancestor.key ?? "·"} › `).join("")}
      {ticketKey(row, data)}
    </span>
  );
}

export function SourceMark(props: { row: TicketRow }) {
  if (props.row.source !== "GITHUB") return null;
  return (
    <GitHubMark
      label={t("views.card.github")}
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  );
}

export function PriorityMark(props: { row: TicketRow }) {
  return (
    <span title={t(`priority.${props.row.priority}`)} className="inline-flex">
      <PriorityIcon priority={props.row.priority} />
    </span>
  );
}

export function LabelPills(props: { row: TicketRow; data: ViewsWorkspace }) {
  const project = projectById(props.data, props.row.projectId);
  return (
    <>
      {props.row.labelIds.map((id) => {
        const label = project?.labels.find((l) => l.id === id);
        if (!label) return null;
        return (
          <Pill key={id}>
            <span
              aria-hidden
              className="size-1.5 rounded-full"
              style={{ background: label.color }}
            />
            {label.name}
          </Pill>
        );
      })}
    </>
  );
}

export function MemberAvatar(props: {
  address: string;
  data: ViewsWorkspace;
  size?: number;
}) {
  const member = props.data.members.find(
    (m) => m.address === props.address.toLowerCase(),
  );
  const name = props.address.startsWith("gh:")
    ? props.address.slice(3)
    : memberName(member, props.address);
  const size = props.size ?? 20;
  return (
    <span
      title={name}
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary text-[10px] font-medium text-secondary-foreground ring-2 ring-kanban-card"
      style={{ width: size, height: size }}
    >
      {member?.avatarUrl ? (
        <img
          src={member.avatarUrl}
          alt={name}
          className="size-full object-cover"
        />
      ) : (
        <Identicon seed={props.address} size={size} />
      )}
    </span>
  );
}

export function Avatars(props: { row: TicketRow; data: ViewsWorkspace }) {
  const people = props.row.assignees.map(
    (a) => a.address ?? `gh:${a.githubLogin}`,
  );
  if (people.length === 0) return null;
  return (
    <span className="flex -space-x-1.5">
      {people.map((address) => (
        <MemberAvatar key={address} address={address} data={props.data} />
      ))}
    </span>
  );
}

function daysSince(iso: string, now: Date) {
  return Math.max(
    0,
    Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000),
  );
}

export function DuePill(props: {
  date: string;
  today: string;
  icon?: "start" | "due";
}) {
  const overdue = props.icon !== "start" && props.date < props.today;
  const Icon = props.icon === "start" ? Calendar : CalendarClock;
  return (
    <Pill
      className={overdue ? "bg-overdue text-destructive-text" : undefined}
      title={
        props.icon === "start"
          ? t("views.property.startDate")
          : t("views.property.dueDate")
      }
    >
      <Icon />
      {formatDate(props.date)}
    </Pill>
  );
}

export function StatusAgePill(props: { row: TicketRow; now: Date }) {
  if (!props.row.statusEnteredAt) return null;
  return (
    <Pill title={t("views.property.statusAge")}>
      <Hourglass />
      {t("views.card.days", {
        count: daysSince(props.row.statusEnteredAt, props.now),
      })}
    </Pill>
  );
}

export function PullRequestPills(props: { row: TicketRow }) {
  return (
    <>
      {props.row.prStates.map((state, i) => (
        <Pill key={`${state}-${i}`}>
          <GitPullRequest />
          {state}
        </Pill>
      ))}
    </>
  );
}

export function UpdatedLine(props: { row: TicketRow; now: Date }) {
  return (
    <span
      data-updated
      className="truncate text-[11px] text-muted-foreground/70"
    >
      {t("views.card.updated", {
        when: formatRelative(props.row.updatedAt, props.now),
      })}
    </span>
  );
}

export function SubTicketProgress(props: { row: TicketRow }) {
  if (props.row.childCount === 0) return null;
  return (
    <Pill title={t("views.property.subTicketProgress")}>
      {t("views.card.progress", {
        done: props.row.childDoneCount,
        total: props.row.childCount,
      })}
    </Pill>
  );
}
