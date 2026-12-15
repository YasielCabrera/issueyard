// The issue's Agents section (05 "Agent sessions"): working sessions, then
// silent ones, then finished ones. A row opens to that session's own
// activity, where it runs, and its actions; "Open…" offers the ways to reach
// the session.
import { Issue } from "document-models/issue";
import {
  Bot,
  ChevronRight,
  CircleCheck,
  CircleDot,
  Folder,
  Link2,
  MessageSquare,
  Play,
  Square,
  SquareTerminal,
  X,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState, type MouseEvent } from "react";
import {
  sameHost,
  sessionsOf,
  shortSessionId,
} from "../../../packages/agent-sessions/src/index.js";
import { HostLabel, SessionState } from "../../components/agent-mark.js";
import { ToolLogo } from "../../components/tool-logo.js";
import { CopyIcon, useCopy } from "../../components/copy-button.js";
import { Button } from "../../components/ui/button.js";
import {
  groupSessions,
  lastSign,
  toolName,
  type AgentSession,
} from "../../lib/agent-sessions.js";
import { at } from "../../lib/dispatch.js";
import { usePlace, type Place } from "../../lib/desktop-sessions.js";
import { useNow } from "../../lib/use-now.js";
import { cn } from "../../lib/utils.js";
import { formatDate, formatRelative, t } from "../../strings/index.js";
import {
  AGENT_VERBS,
  activityEntries,
  type Entry,
  type Operation,
} from "./activity.js";
import { entryText, namesFor } from "./activity-view.js";
import {
  directWay,
  openChoice,
  openSession,
  setOpensDirectly,
  useOpensDirectly,
} from "./agent-open.js";
import {
  OpenSessionDialog,
  copyWithToast,
  recipeOf,
} from "./open-session-dialog.js";
import { personName, type Edit } from "./properties.js";
import { permissions, type IssueScope } from "./scope.js";
import { SectionHeading } from "./sections.js";

type Agent = IssueScope["workspace"]["state"]["global"]["agents"][number];

/**
 * The entries of one session: its own start, finish and stop, and what its
 * agent did on the issue while it worked.
 */
export function sessionTrail(
  entries: readonly Entry[],
  session: AgentSession,
  appKey: string | null,
): Entry[] {
  const start = Date.parse(session.startedAt);
  const end = session.finishedAt ? Date.parse(session.finishedAt) : Infinity;
  return entries.filter((entry) =>
    AGENT_VERBS.has(entry.verb)
      ? entry.values.agentId === session.agentId &&
        entry.values.sessionId === (session.sessionId ?? "")
      : !!appKey &&
        entry.signer.appKey === appKey &&
        entry.at >= start &&
        entry.at <= end,
  );
}

const TRAIL_ICON: Record<string, LucideIcon> = {
  agentStarted: Play,
  agentWorking: CircleDot,
  agentFinished: CircleCheck,
  agentStopped: Square,
};

export function AgentsSection(props: {
  scope: IssueScope;
  edit: Edit;
  operations: readonly Operation[];
  now?: Date;
}) {
  const { scope } = props;
  const sessions = sessionsOf(scope.issue.state.global);
  const tick = useNow(sessions.some((s) => s.state === "WORKING"));
  const now = props.now ?? tick;
  const place = usePlace();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [chooser, setChooser] = useState<{
    id: string;
    opener: HTMLElement | null;
  } | null>(null);
  const entries = useMemo(
    () => activityEntries(props.operations, namesFor(scope, now)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.operations, scope.project, scope.issues, scope.workspace],
  );
  if (sessions.length === 0) return null;
  const { working, silent, finished } = groupSessions(sessions, now);
  const agents = scope.workspace.state.global.agents;
  const agentOf = (id: string) => agents.find((a) => a.id === id);
  const nameOf = (session: AgentSession) =>
    toolName(session.tool) ??
    agentOf(session.agentId)?.label ??
    t("agentSessions.agent");
  const chosen = [...working, ...silent, ...finished].find(
    (s) => s.id === chooser?.id,
  );
  const row = (session: AgentSession) => (
    <SessionRow
      key={session.id}
      scope={scope}
      edit={props.edit}
      session={session}
      agent={agentOf(session.agentId)}
      name={nameOf(session)}
      trail={sessionTrail(
        entries,
        session,
        agentOf(session.agentId)?.appKey ?? null,
      )}
      place={place}
      now={now}
      open={expanded.has(session.id)}
      onToggle={() =>
        setExpanded((current) => {
          const next = new Set(current);
          if (!next.delete(session.id)) next.add(session.id);
          return next;
        })
      }
      onChoose={(opener) => setChooser({ id: session.id, opener })}
    />
  );
  return (
    <section
      aria-label={t("agentSessions.section")}
      data-slot="agent-sessions"
      className="flex flex-col gap-2"
    >
      <SectionHeading
        icon={Bot}
        title={t("agentSessions.section")}
        count={t("agentSessions.working", { count: working.length })}
      />
      {working.length > 0 && (
        <ul className="flex flex-col gap-1.5">{working.map(row)}</ul>
      )}
      {silent.length > 0 && (
        <ul className="flex flex-col gap-1.5">{silent.map(row)}</ul>
      )}
      {finished.length > 0 && (
        <>
          <h3 className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <CircleCheck aria-hidden className="size-3" />
            {t("agentSessions.finishedGroup")}
            <span className="tabular-nums">{finished.length}</span>
          </h3>
          <ul className="flex flex-col gap-1.5">{finished.map(row)}</ul>
        </>
      )}
      {chosen && place && (
        <OpenSessionDialog
          session={chosen}
          name={nameOf(chosen)}
          place={place}
          now={now}
          returnFocus={chooser?.opener ?? null}
          onClose={() => setChooser(null)}
        />
      )}
    </section>
  );
}

function SessionRow(props: {
  scope: IssueScope;
  edit: Edit;
  session: AgentSession;
  agent: Agent | undefined;
  name: string;
  trail: Entry[];
  place: Place | undefined;
  now: Date;
  open: boolean;
  onToggle: () => void;
  onChoose: (opener: HTMLElement) => void;
}) {
  const { scope, session, agent, name, place, now, open } = props;
  const working = session.state === "WORKING";
  const choice = place ? openChoice(session, place) : null;
  const way = choice && directWay(session, choice);
  const direct = useOpensDirectly(session.tool, way);
  const person = agent ? personName(scope, agent.onBehalfOf) : "";
  const when = new Date(lastSign(session));
  const relative = formatRelative(when, now);
  const recipe = choice && recipeOf(choice);
  const onOpen = (event: MouseEvent<HTMLButtonElement>) => {
    if (!place || !choice) return;
    if (direct) void openSession(session, choice, place, name);
    else props.onChoose(event.currentTarget);
  };
  return (
    <li
      data-agent-session={session.id}
      data-state={session.state}
      className={cn(
        "rounded-lg px-3 py-2.5",
        working ? "bg-muted" : "border",
        agent?.revokedAt && "opacity-60",
      )}
    >
      <div className="flex items-start gap-2">
        <Button
          variant="ghost"
          size="icon-xs"
          className="-ms-1 text-muted-foreground"
          aria-expanded={open}
          aria-label={open ? t("agentSessions.hide") : t("agentSessions.show")}
          onClick={props.onToggle}
        >
          <ChevronRight
            aria-hidden
            className={cn(
              "transition-transform duration-150",
              open && "rotate-90",
            )}
          />
        </Button>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex min-w-48 flex-1 basis-56 flex-col gap-0.5">
            <div className="flex min-w-0 items-baseline gap-1.5 text-sm">
              <span
                className="truncate font-medium"
                title={agent?.label ?? undefined}
              >
                {name}
              </span>
              {person && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {t("agentSessions.for", { person })}
                </span>
              )}
              {agent?.revokedAt && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {t("agentSessions.revoked")}
                </span>
              )}
            </div>
            <p
              title={session.note ?? undefined}
              className={cn(
                "text-xs text-muted-foreground",
                open ? "break-words" : "truncate",
              )}
            >
              {session.note || t("agentSessions.noNote")}
            </p>
          </div>
          <div className="ms-auto flex shrink-0 items-center gap-2.5">
            <SessionState session={session} now={now} />
            <time
              dateTime={when.toISOString()}
              title={formatDate(when, now)}
              className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
            >
              {working
                ? t("agentSessions.updated", { when: relative })
                : relative}
            </time>
            <Button
              variant="outline"
              size="xs"
              className="h-7 gap-1.5"
              disabled={!place}
              onClick={onOpen}
            >
              <ToolLogo tool={session.tool} />
              {direct
                ? t("agentSessions.openIn", { tool: name })
                : t("agentSessions.open")}
            </Button>
          </div>
        </div>
      </div>
      {open && (
        <div className="mt-3 ms-7 flex flex-col gap-3">
          {props.trail.length > 0 && (
            <ol
              aria-label={t("agentSessions.trail")}
              className="ms-1 flex flex-col gap-1.5 border-s ps-3 text-xs text-muted-foreground"
            >
              {props.trail.map((entry) => (
                <TrailLine
                  key={entry.id}
                  scope={scope}
                  entry={entry}
                  now={now}
                />
              ))}
            </ol>
          )}
          <Where
            session={session}
            name={name}
            here={!!place?.desktop && sameHost(session.host, place.host)}
          />
          <div className="flex flex-wrap items-center gap-2">
            {recipe && (
              <Button
                variant="outline"
                size="xs"
                className="h-7"
                onClick={() => copyWithToast(recipe.value)}
              >
                {recipe.kind === "link" ? (
                  <Link2 aria-hidden />
                ) : (
                  <SquareTerminal aria-hidden />
                )}
                {recipe.kind === "link"
                  ? t("agentSessions.copyLink")
                  : t("agentSessions.copyCommand")}
              </Button>
            )}
            {direct && session.tool && way && (
              <Button
                variant="link"
                size="xs"
                className="h-7 text-muted-foreground"
                title={t("agentSessions.alwaysAskHint", { tool: name })}
                onClick={() => setOpensDirectly(session.tool!, way, false)}
              >
                {t("agentSessions.alwaysAsk")}
              </Button>
            )}
            {permissions(scope).edit && (
              <Button
                variant="ghost"
                size="xs"
                className="ms-auto h-7 text-destructive-text hover:text-destructive-text"
                onClick={() =>
                  void props.edit.edit(
                    Issue.actions.clearAgent({ id: session.id, at: at() }),
                    { undoable: false },
                  )
                }
              >
                <X aria-hidden />
                {t("agentSessions.clear")}
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

function TrailLine(props: { scope: IssueScope; entry: Entry; now: Date }) {
  const { entry, now } = props;
  const comment =
    entry.family === "comment"
      ? props.scope.issue.state.global.comments.find(
          (c) => c.id === entry.commentId,
        )
      : undefined;
  const Icon =
    TRAIL_ICON[entry.verb] ??
    (entry.family === "comment"
      ? MessageSquare
      : entry.family === "links"
        ? Link2
        : CircleDot);
  const body = comment?.body.replace(/\s+/g, " ").trim() ?? "";
  const text = comment
    ? t("agentSessions.commented", {
        text: body.length > 140 ? `${body.slice(0, 139)}…` : body,
      })
    : entryText(entry);
  const time = new Date(entry.at);
  return (
    <li className="flex items-start gap-1.5">
      <Icon aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span className="min-w-0 break-words">
        {text}{" "}
        <time dateTime={time.toISOString()} title={formatDate(time, now)}>
          {`· ${formatRelative(time, now)}`}
        </time>
      </span>
    </li>
  );
}

function Where(props: { session: AgentSession; name: string; here: boolean }) {
  const { session } = props;
  const short = shortSessionId(session.sessionId);
  const { copied, copy } = useCopy(t("agentSessions.copyFailed"));
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {session.tool && (
        <span className="inline-flex items-center gap-1.5">
          <ToolLogo tool={session.tool} />
          {props.name}
        </span>
      )}
      {session.host && <HostLabel host={session.host} here={props.here} />}
      {session.cwd && (
        <span
          className="inline-flex min-w-0 items-center gap-1"
          title={t("agentSessions.folder")}
        >
          <Folder aria-hidden className="size-3 shrink-0" />
          <code className="truncate font-mono">{session.cwd}</code>
        </span>
      )}
      {short && session.sessionId && (
        <span className="inline-flex items-center gap-0.5">
          <code
            className="font-mono"
            title={`${t("agentSessions.sessionId")}: ${session.sessionId}`}
          >
            {short}
          </code>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={
              copied
                ? t("agentSessions.copied")
                : t("agentSessions.copySessionId")
            }
            className="text-muted-foreground hover:text-foreground"
            onClick={() => copy(session.sessionId!)}
          >
            <CopyIcon copied={copied} />
          </Button>
        </span>
      )}
    </div>
  );
}
