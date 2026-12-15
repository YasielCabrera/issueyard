// The marks of agent sessions (05 "Agent sessions"): a tool's two letters,
// the working dot, and the summary a card or a list row shows.
import { Bot, CircleCheck, Laptop, Server } from "lucide-react";
import {
  groupSessions,
  toolMark,
  toolName,
  type AgentSessionRow,
} from "../lib/agent-sessions.js";
import { useNow } from "../lib/use-now.js";
import { cn } from "../lib/utils.js";
import { t } from "../strings/index.js";

/** The tool's two letters in a tile; a robot when the session names no tool. */
export function ToolMark(props: {
  tool: string | null | undefined;
  large?: boolean;
}) {
  const mark = toolMark(props.tool);
  if (!mark)
    return (
      <Bot
        aria-hidden
        className={cn("shrink-0", props.large ? "size-5" : "size-3.5")}
      />
    );
  return (
    <span
      aria-hidden
      data-tool-mark={mark}
      className={cn(
        "inline-grid shrink-0 place-items-center bg-secondary font-mono leading-none font-semibold tracking-tight text-foreground ring-1 ring-border ring-inset",
        props.large
          ? "size-7 rounded-md text-[11px]"
          : "size-[18px] rounded-[4px] text-[9px]",
      )}
    >
      {mark}
    </span>
  );
}

/** The green dot of a working session; it pulses where it stands alone. */
export function WorkingDot(props: { pulse?: boolean }) {
  return (
    <span aria-hidden className="relative inline-flex size-2 shrink-0">
      {props.pulse && (
        <span className="absolute inline-flex size-full rounded-full bg-health-on-track opacity-60 motion-safe:animate-ping" />
      )}
      <span className="relative inline-flex size-2 rounded-full bg-health-on-track" />
    </span>
  );
}

/**
 * A card's or a row's agent mark: the latest working session's tool and how
 * many work, else "Finished" when one finished, else nothing. A working
 * session silent too long counts finished, from the minute it goes quiet.
 * `label` names an agent for the tooltip, such as "Claude Code on
 * alice-laptop".
 */
export function SessionsMark(props: {
  sessions: readonly AgentSessionRow[];
  label: (agentId: string) => string | null;
}) {
  const now = useNow(props.sessions.some((s) => s.state === "WORKING"));
  const { working, finished } = groupSessions(props.sessions, now);
  if (working.length === 0 && finished.length === 0) return null;
  const first = working[0];
  const title = [...working, ...finished]
    .map((s) =>
      t("agentSessions.mark.line", {
        agent:
          props.label(s.agentId) ??
          toolName(s.tool) ??
          t("agentSessions.agent"),
        state: t(`agentSessions.state.${s.state}`),
      }),
    )
    .join("\n");
  return (
    <span
      data-agent-mark={first ? "working" : "finished"}
      title={title}
      className={cn(
        "inline-flex min-w-0 shrink items-center gap-1 text-xs text-muted-foreground",
        !first && "opacity-75",
      )}
    >
      <Bot aria-hidden className="size-3.5 shrink-0" />
      {first ? (
        <WorkingDot />
      ) : (
        <CircleCheck aria-hidden className="size-3 shrink-0" />
      )}
      <span aria-hidden className="truncate">
        {first
          ? (toolName(first.tool) ?? t("agentSessions.agent"))
          : t("agentSessions.state.FINISHED")}
      </span>
      {working.length > 1 && (
        <span aria-hidden className="tabular-nums">
          {working.length}
        </span>
      )}
      <span className="sr-only">
        {first
          ? t("agentSessions.mark.working", { count: working.length })
          : t("agentSessions.mark.finished")}
      </span>
    </span>
  );
}

/** A session's state as a word with its mark: the pulsing dot, or a check. */
export function SessionState(props: { state: AgentSessionRow["state"] }) {
  const working = props.state === "WORKING";
  return (
    <span
      data-session-state={props.state}
      className={cn(
        "inline-flex items-center gap-1.5 text-xs whitespace-nowrap",
        !working && "text-muted-foreground",
      )}
    >
      {working ? (
        <WorkingDot pulse />
      ) : (
        <CircleCheck aria-hidden className="size-3.5 shrink-0" />
      )}
      {t(`agentSessions.state.${props.state}`)}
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
