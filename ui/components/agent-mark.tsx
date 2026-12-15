// The marks of agent sessions (05 "Agent sessions"): the chip of a working
// session, and the summary a card or a list row shows.
import { CircleCheck, Laptop, Server } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import {
  groupSessions,
  toolName,
  type AgentSessionRow,
  type RowSession,
} from "../lib/agent-sessions.js";
import { useNow } from "../lib/use-now.js";
import { cn } from "../lib/utils.js";
import { formatElapsed, formatRelative, t } from "../strings/index.js";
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

const elapsedOf = (session: RowSession, now: Date) =>
  session.startedAt && formatElapsed(session.startedAt, now);

/** What each session does, for the tooltip. `label` names the agent, such as "Claude Code on alice-laptop". */
function SessionLines(props: {
  sessions: readonly RowSession[];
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
            : formatRelative(s.finishedAt ?? s.updatedAt, props.now);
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
 * and how long one works or how many do, else "Finished" when one finished,
 * else nothing. A working session silent too long counts finished, from the
 * minute it goes quiet.
 */
export function SessionsMark(props: {
  sessions: readonly RowSession[];
  label: (agentId: string) => string | null;
}) {
  const now = useNow(props.sessions.some((s) => s.state === "WORKING"));
  const { working, finished } = groupSessions(props.sessions, now);
  if (working.length === 0 && finished.length === 0) return null;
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
            sessions={[...working, ...finished]}
            label={props.label}
            now={now}
          />
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** A session's state in the issue: the working chip with how long it works, or "Finished" with a check. */
export function SessionState(props: { session: AgentSessionRow; now: Date }) {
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
  return (
    <span
      data-session-state="FINISHED"
      className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground"
    >
      <CircleCheck aria-hidden className="size-3.5 shrink-0" />
      {t("agentSessions.state.FINISHED")}
    </span>
  );
}

/** The computer a session runs on, and whether it is this one. */
export function HostLabel(props: { host: string; here: boolean }) {
  const Icon = props.here ? Laptop : Server;
  return (
    <span
      data-here={props.here || undefined}
      title={props.here ? undefined : t("agentSessions.otherComputer")}
      className={cn(
        "inline-flex min-w-0 items-center gap-1",
        props.here && "text-foreground",
      )}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="truncate">
        {props.here
          ? t("agentSessions.thisComputer", { host: props.host })
          : props.host}
      </span>
    </span>
  );
}
