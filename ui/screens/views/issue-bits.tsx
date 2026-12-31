// Small pieces a card and a row share: key, labels, avatars and meta pills
// (12 §5.1 "Card anatomy").
import {
  Calendar,
  CalendarClock,
  GitPullRequest,
  Hourglass,
} from "lucide-react";
import { SessionsMark } from "../../components/agent-mark.js";
import { GitHubMark } from "../../components/github-mark.js";
import { Identicon } from "../../components/identicon.js";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PriorityIcon } from "../../components/priority-icon.js";
import { StatusIcon } from "../../components/status-icon.js";
import type { IssueRow } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import { formatDate, formatRelative, t } from "../../strings/index.js";
import {
  assigneeKey,
  memberName,
  projectById,
  issueKey,
  rowSessions,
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

export function IssueStatusIcon(props: {
  row: IssueRow;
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
  row: IssueRow;
  data: ViewsWorkspace;
}) {
  const { row, data } = props;
  const provisional = !row.key;
  return (
    <span
      data-issue-key={issueKey(row, data)}
      className={cn("truncate text-xs tabular-nums text-muted-foreground")}
      title={provisional ? t("views.card.provisional") : undefined}
    >
      {row.parentChain.map((ancestor) => `${ancestor.key ?? "·"} › `).join("")}
      {issueKey(row, data)}
    </span>
  );
}

/** The agents working on, last seen on or finished with the issue (05 "Agent sessions"). */
export function RowAgentMark(props: { row: IssueRow; data: ViewsWorkspace }) {
  const { data } = props;
  const { statusCategory } = props.row;
  return (
    <SessionsMark
      sessions={rowSessions(data, props.row)}
      label={(id) => data.agentLabels?.get(id) ?? null}
      closed={statusCategory === "COMPLETED" || statusCategory === "CANCELED"}
    />
  );
}

export function SourceMark(props: { row: IssueRow }) {
  if (props.row.source !== "GITHUB") return null;
  return (
    <GitHubMark
      label={t("views.card.github")}
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  );
}

export function PriorityMark(props: { row: IssueRow }) {
  return (
    <span title={t(`priority.${props.row.priority}`)} className="inline-flex">
      <PriorityIcon priority={props.row.priority} />
    </span>
  );
}

function rowLabels(row: IssueRow, data: ViewsWorkspace) {
  const project = projectById(data, row.projectId);
  return row.labelIds.flatMap((id) => {
    const label = project?.labels.find((l) => l.id === id);
    return label ? [label] : [];
  });
}

function LabelPill(props: {
  label: { name: string; color: string };
  className?: string;
}) {
  return (
    <Pill title={props.label.name} className={props.className}>
      <span
        aria-hidden
        className="size-1.5 shrink-0 rounded-full"
        style={{ background: props.label.color }}
      />
      <span className="truncate">{props.label.name}</span>
    </Pill>
  );
}

export function LabelPills(props: { row: IssueRow; data: ViewsWorkspace }) {
  return (
    <>
      {rowLabels(props.row, props.data).map((label) => (
        <LabelPill key={label.id} label={label} />
      ))}
    </>
  );
}

const PILL_GAP = 4;

/**
 * How many chips of `widths` fit in `available` pixels, keeping room for a
 * `more`-wide "+N" chip when some don't. At least one, which then truncates.
 */
export function chipsThatFit(
  widths: readonly number[],
  more: number,
  available: number,
): number {
  const all =
    widths.reduce((sum, w) => sum + w, 0) +
    PILL_GAP * Math.max(widths.length - 1, 0);
  if (all <= available) return widths.length;
  let used = more;
  let count = 0;
  for (const width of widths) {
    used += width + PILL_GAP;
    if (used > available) break;
    count++;
  }
  return Math.max(count, Math.min(widths.length, 1));
}

/**
 * The labels on one line: whole chips that fit, then "+N" naming the rest on
 * hover. An invisible copy at natural width gives the measurements.
 */
export function FittedLabelPills(props: {
  row: IssueRow;
  data: ViewsWorkspace;
}) {
  const labels = rowLabels(props.row, props.data);
  const box = useRef<HTMLSpanElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(labels.length);
  const shape = labels.map((l) => `${l.id}\u0000${l.name}`).join("\u0001");

  useLayoutEffect(() => {
    const outer = box.current;
    const row = ruler.current;
    if (!outer || !row) return;
    const measure = () => {
      const widths = [...row.children].map(
        (el) => el.getBoundingClientRect().width,
      );
      const more = widths.pop() ?? 0;
      setShown(chipsThatFit(widths, more, outer.clientWidth));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(row);
    return () => observer.disconnect();
  }, [shape]);

  const rest = labels.slice(shown);
  return (
    <span
      ref={box}
      data-testid="label-pills"
      className="relative flex min-w-0 flex-1 gap-1 overflow-hidden"
    >
      {labels.slice(0, shown).map((label, index) => (
        <LabelPill
          key={label.id}
          label={label}
          className={index === 0 ? "min-w-0" : "shrink-0"}
        />
      ))}
      {rest.length > 0 && (
        <Pill title={rest.map((l) => l.name).join(", ")} className="shrink-0">
          +{rest.length}
        </Pill>
      )}
      <span
        ref={ruler}
        aria-hidden
        className="pointer-events-none invisible absolute flex w-max gap-1"
      >
        {labels.map((label) => (
          <LabelPill key={label.id} label={label} className="shrink-0" />
        ))}
        <Pill className="shrink-0">+{labels.length}</Pill>
      </span>
    </span>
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

export function Avatars(props: { row: IssueRow; data: ViewsWorkspace }) {
  const people = props.row.assignees.map(assigneeKey);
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

export function StatusAgePill(props: { row: IssueRow; now: Date }) {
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

export function PullRequestPills(props: { row: IssueRow }) {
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

export function UpdatedLine(props: { row: IssueRow; now: Date }) {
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

export function SubIssueProgress(props: { row: IssueRow }) {
  if (props.row.childCount === 0) return null;
  return (
    <Pill title={t("views.property.subIssueProgress")}>
      {t("views.card.progress", {
        done: props.row.childDoneCount,
        total: props.row.childCount,
      })}
    </Pill>
  );
}
