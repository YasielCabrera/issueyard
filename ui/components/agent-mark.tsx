// The marks of agent sessions (05 "Agent sessions"): the chip of a working
// session, and the summary a card or a list row shows.
import {
  CircleCheck,
  CircleDashed,
  Folder,
  Laptop,
  Server,
} from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import {
  SILENT_SHOWN_MS,
  type ReadAs,
} from "../../packages/agent-sessions/src/index.js";
import {
  groupSessions,
  lastSign,
  toolName,
  type AgentSession,
  type RowSession,
} from "../lib/agent-sessions.js";
import { folderName, hostName } from "../lib/short-names.js";
import { useNow } from "../lib/use-now.js";
import { cn } from "../lib/utils.js";
import { formatElapsed, formatRelative, t } from "../strings/index.js";
import { ShortValue } from "./short-value.js";
import { ToolLogo } from "./tool-logo.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./ui/tooltip.js";

/** A card shows at most this many logos; the count says how many work. */
const LOGOS_SHOWN = 3;

/** One sweep of `--animate-agent-sheen` (style.css). */
const SHEEN_MS = 2400;

/** The light that crosses a working chip. Every chip on the page sweeps in step, whenever it mounted. */
function Sheen() {
  const [delay] = useState(() => `${-(performance.now() % SHEEN_MS)}ms`);
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      <span
        style={{ animationDelay: delay }}
        className="absolute inset-0 -translate-x-full bg-linear-100 from-transparent from-20% via-agent-sheen to-transparent to-80% motion-safe:animate-agent-sheen"
      />
    </span>
  );
}

const CHIP =
  "relative inline-flex h-[22px] max-w-full min-w-0 items-center gap-1.5 rounded-sm border px-1.5 text-xs whitespace-nowrap";

/** Says that an agent works: a bordered chip with a moving sheen, or a green dot under reduced motion. */
function WorkingChip({
  logos,
  elapsed,
  children,
  className,
  ...rest
}: ComponentProps<"span"> & { logos?: ReactNode; elapsed?: string | null }) {
  return (
    <span
      {...rest}
      className={cn(CHIP, "border-foreground/20 text-foreground", className)}
    >
      <Sheen />
      <span
        aria-hidden
        className="hidden size-2 shrink-0 rounded-full bg-health-on-track motion-reduce:block"
      />
      {logos && (
        <span aria-hidden className="relative inline-flex items-center gap-1">
          {logos}
        </span>
      )}
      <span className="relative inline-flex min-w-0 gap-1.5">
        {children}
        {elapsed && (
          <span className="text-muted-foreground tabular-nums">{elapsed}</span>
        )}
      </span>
    </span>
  );
}

const elapsedOf = (session: Pick<RowSession, "startedAt">, now: Date) =>
  session.startedAt && formatElapsed(session.startedAt, now);

/** What each session does, for the tooltip. `label` names the agent, such as "Claude Code on alice-laptop". */
function SessionLines(props: {
  sessions: readonly ReadAs<RowSession>[];
  label: (agentId: string) => string | null;
  now: Date;
}) {
  return (
    <ul className="flex flex-col gap-2">
      {props.sessions.map((s) => {
        const state = t(`agentSessions.state.${s.state}`);
        const time =
          s.state === "WORKING"
            ? elapsedOf(s, props.now)
            : formatRelative(lastSign(s), props.now);
        return (
          <li key={s.id} className="flex flex-col">
            <span className="font-medium">
              {t("agentSessions.mark.line", {
                agent:
                  props.label(s.agentId) ??
                  toolName(s.tool) ??
                  t("agentSessions.agent"),
                state: time ? `${state} ${time}` : state,
              })}
            </span>
            {s.note && <span className="break-words">{s.note}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A card's or a row's agent mark: the logos of the working sessions' tools
 * and how long one works or how many do, else "Finished" or when the agent
 * was last seen, whichever came last, else nothing. A silent session counts
 * for a day, and not on a closed issue, where nobody waits for its agent.
 */
export function SessionsMark(props: {
  sessions: readonly RowSession[];
  label: (agentId: string) => string | null;
  /** Whether the issue is completed or canceled. */
  closed?: boolean;
}) {
  const now = useNow(props.sessions.some((s) => s.state === "WORKING"));
  const { working, finished, ...rest } = groupSessions(props.sessions, now);
  const silent = rest.silent.filter(
    (s) =>
      !props.closed &&
      // The index names only an agent that works, so a row it fetches next has none.
      s.startedAt !== null &&
      now.getTime() - Date.parse(s.updatedAt) < SILENT_SHOWN_MS,
  );
  if (working.length + silent.length + finished.length === 0) return null;
  const lost =
    silent.length > 0 &&
    (finished.length === 0 ||
      Date.parse(lastSign(silent[0])) > Date.parse(lastSign(finished[0])))
      ? silent[0]
      : null;
  const tools = working
    .map((s) => toolName(s.tool) ?? t("agentSessions.agent"))
    .join(", ");
  return (
    <TooltipProvider delayDuration={300} disableHoverableContent>
      <Tooltip>
        <TooltipTrigger asChild>
          {working.length > 0 ? (
            <WorkingChip
              data-agent-mark="working"
              logos={working.slice(0, LOGOS_SHOWN).map((s) => (
                <ToolLogo key={s.id} tool={s.tool} />
              ))}
              elapsed={working.length === 1 ? elapsedOf(working[0], now) : null}
            >
              <span aria-hidden>
                {working.length === 1
                  ? t("agentSessions.state.WORKING")
                  : t("agentSessions.working", { count: working.length })}
              </span>
              <span className="sr-only">
                {t("agentSessions.mark.working", {
                  count: working.length,
                  tools,
                })}
              </span>
            </WorkingChip>
          ) : lost ? (
            <span
              data-agent-mark="silent"
              className={cn(CHIP, "border-dashed text-muted-foreground")}
            >
              <ToolLogo tool={lost.tool} />
              <span aria-hidden className="truncate">
                {/* A narrow title column keeps room for the issue's title. */}
                <span className="@max-xs/title:hidden">
                  {t("agentSessions.state.SILENT")}{" "}
                </span>
                {formatRelative(lost.updatedAt, now)}
              </span>
              <span className="sr-only">
                {t("agentSessions.mark.silent", {
                  agent: toolName(lost.tool) ?? t("agentSessions.agent"),
                  when: formatRelative(lost.updatedAt, now),
                })}
              </span>
            </span>
          ) : (
            <span
              data-agent-mark="finished"
              className={cn(CHIP, "text-muted-foreground")}
            >
              <CircleCheck aria-hidden className="size-3 shrink-0" />
              <span aria-hidden>{t("agentSessions.state.FINISHED")}</span>
              <span className="sr-only">
                {t("agentSessions.mark.finished")}
              </span>
            </span>
          )}
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4} className="max-w-72">
          <SessionLines
            sessions={[...working, ...silent, ...finished]}
            label={props.label}
            now={now}
          />
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** A session's state in the issue: the working chip with how long it works, "Last seen", or "Finished" with a check. */
export function SessionState(props: {
  session: AgentSession;
  now: Date;
  /** Says when a silent session was last seen, where no time stands next to it. */
  withTime?: boolean;
}) {
  const { session, now } = props;
  if (session.state === "WORKING")
    return (
      <WorkingChip
        data-session-state="WORKING"
        elapsed={elapsedOf(session, now)}
      >
        {t("agentSessions.state.WORKING")}
      </WorkingChip>
    );
  const Icon = session.state === "SILENT" ? CircleDashed : CircleCheck;
  return (
    <span
      data-session-state={session.state}
      className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground"
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {t(`agentSessions.state.${session.state}`)}
      {props.withTime &&
        session.state === "SILENT" &&
        ` ${formatRelative(session.updatedAt, now)}`}
    </span>
  );
}

/** The computer a session runs on, by its short name or as this one. */
export function HostLabel(props: { host: string; here: boolean }) {
  const Icon = props.here ? Laptop : Server;
  return (
    <span
      data-here={props.here || undefined}
      className="inline-flex max-w-full min-w-0 items-center gap-1"
    >
      <Icon
        role="img"
        aria-label={t("agentSessions.computer")}
        className="size-3 shrink-0"
      />
      <ShortValue
        short={
          props.here ? t("agentSessions.thisComputer") : hostName(props.host)
        }
        full={props.host}
      />
    </span>
  );
}

/** The folder a session runs in, by its short name. */
export function FolderLabel(props: { cwd: string }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1">
      <Folder
        role="img"
        aria-label={t("agentSessions.folder")}
        className="size-3 shrink-0"
      />
      <ShortValue short={folderName(props.cwd)} full={props.cwd} />
    </span>
  );
}
