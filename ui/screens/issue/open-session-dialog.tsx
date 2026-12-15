// The "Open…" chooser of an agent session (05 "Agent sessions"): where the
// session runs, then each way to reach it from here.
import {
  Copy,
  ExternalLink,
  Folder,
  Globe,
  Link2,
  Server,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { HostLabel, SessionState } from "../../components/agent-mark.js";
import { ToolLogo } from "../../components/tool-logo.js";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Label } from "../../components/ui/label.js";
import {
  sameHost,
  shortSessionId,
} from "../../../packages/agent-sessions/src/index.js";
import type { AgentSession } from "../../lib/agent-sessions.js";
import type { Place } from "../../lib/desktop-sessions.js";
import { cn } from "../../lib/utils.js";
import { t, type MessageKey } from "../../strings/index.js";
import {
  directWay,
  openChoice,
  openSession,
  setOpensDirectly,
  type OpenChoice,
} from "./agent-open.js";

/** Copies `text` and says so in a toast. */
export function copyWithToast(text: string) {
  void navigator.clipboard.writeText(text).then(
    () => toast(t("agentSessions.copied")),
    () => toast.error(t("agentSessions.copyFailed")),
  );
}

/** The command or link of a session's target, to copy and run elsewhere. */
export function recipeOf(choice: OpenChoice) {
  const { target } = choice;
  if (!target) return null;
  return target.kind === "url"
    ? { kind: "link" as const, value: target.url }
    : { kind: "command" as const, value: target.display };
}

/** `key`'s text with the `code` values set as code. */
function withCode(
  key: MessageKey,
  values: Record<string, string>,
  code: Record<string, string>,
): ReactNode[] {
  const marks = Object.fromEntries(
    Object.keys(code).map((name) => [name, `\u0000${name}\u0000`]),
  );
  return t(key, { ...values, ...marks })
    .split("\u0000")
    .map((part, i) =>
      i % 2 === 1 ? (
        <code key={i} className="font-mono text-[11px] break-all">
          {code[part]}
        </code>
      ) : (
        part
      ),
    );
}

function Option(props: {
  icon: LucideIcon;
  title: string;
  hint: ReactNode;
  primary?: boolean;
  onClick: () => void;
}) {
  const Icon = props.icon;
  return (
    <button
      type="button"
      data-primary={props.primary || undefined}
      onClick={props.onClick}
      className={cn(
        "grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5 rounded-lg border px-3 py-2.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
        props.primary && "border-foreground/70",
      )}
    >
      <Icon aria-hidden className="row-span-2 mt-0.5 size-4" />
      <span className="font-medium">{props.title}</span>
      <span className="min-w-0 text-xs [overflow-wrap:anywhere] text-muted-foreground">
        {props.hint}
      </span>
    </button>
  );
}

export function OpenSessionDialog(props: {
  session: AgentSession;
  /** The tool's name, or the agent's when the session names no tool. */
  name: string;
  place: Place;
  now: Date;
  /** Where focus goes back to when the dialog closes: the button that opened it. */
  returnFocus: HTMLElement | null;
  onClose: () => void;
}) {
  const { session, name, place } = props;
  const choice = openChoice(session, place);
  const recipe = recipeOf(choice);
  const short = shortSessionId(session.sessionId);
  // Only the tool's own way on this computer can be remembered, and only
  // when the person opens with the box ticked.
  const way = directWay(session, choice);
  const [remember, setRemember] = useState(false);
  const rememberId = useId();
  const here = !!place.desktop && sameHost(session.host, place.host);
  const host = session.host ?? t("agentSessions.dialog.unknownHost");
  const open = () => {
    if (remember && way && session.tool)
      setOpensDirectly(session.tool, way, true);
    props.onClose();
    void openSession(session, choice, place, name);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        className="gap-3 sm:max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          props.returnFocus?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <ToolLogo tool={session.tool} large />
            <span>
              {t("agentSessions.dialog.title", { tool: name })}
              {short && (
                <>
                  {" "}
                  <code className="font-mono text-sm">{short}</code>
                </>
              )}
            </span>
          </DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              {session.host && <HostLabel host={session.host} here={here} />}
              {session.cwd && (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <Folder aria-hidden className="size-3 shrink-0" />
                  <code className="truncate font-mono">{session.cwd}</code>
                </span>
              )}
              <SessionState session={session} now={props.now} withTime />
            </div>
          </DialogDescription>
        </DialogHeader>
        {choice.way && choice.target && (
          <Option
            primary
            icon={
              choice.way === "terminal"
                ? SquareTerminal
                : choice.way === "browser"
                  ? Globe
                  : ExternalLink
            }
            title={
              choice.way === "terminal"
                ? t("agentSessions.dialog.terminal")
                : choice.way === "browser"
                  ? t("agentSessions.dialog.browser")
                  : t("agentSessions.dialog.tool", { tool: name })
            }
            hint={
              choice.target.kind === "command"
                ? withCode(
                    "agentSessions.dialog.terminalHint",
                    { cwd: choice.target.cwd },
                    { command: choice.target.display },
                  )
                : withCode(
                    "agentSessions.dialog.linkHint",
                    {},
                    { url: choice.target.url },
                  )
            }
            onClick={open}
          />
        )}
        {choice.elsewhere && recipe && (
          <p
            data-slot="open-elsewhere"
            className="flex gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground"
          >
            <Server aria-hidden className="mt-px size-3.5 shrink-0" />
            <span>
              {t(
                choice.elsewhere === "otherComputer"
                  ? "agentSessions.dialog.elsewhere"
                  : "agentSessions.dialog.browserOnly",
                { host, kind: recipe.kind },
              )}
            </span>
          </p>
        )}
        {!choice.target && (
          <p
            data-slot="open-unavailable"
            className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground"
          >
            {t("agentSessions.dialog.cantReopen", { tool: name })}
          </p>
        )}
        {recipe && (
          <Option
            icon={recipe.kind === "link" ? Link2 : Copy}
            title={
              recipe.kind === "link"
                ? t("agentSessions.copyLink")
                : t("agentSessions.copyCommand")
            }
            hint={
              <code className="font-mono text-[11px] break-all">
                {recipe.value}
              </code>
            }
            onClick={() => copyWithToast(recipe.value)}
          />
        )}
        {session.sessionId && (
          <Option
            icon={Copy}
            title={t("agentSessions.copySessionId")}
            hint={
              <code className="font-mono text-[11px] break-all">
                {session.sessionId}
              </code>
            }
            onClick={() => copyWithToast(session.sessionId!)}
          />
        )}
        {way && session.tool && (
          <div className="flex items-center gap-2">
            <Checkbox
              id={rememberId}
              checked={remember}
              onCheckedChange={(checked) => setRemember(checked === true)}
            />
            <Label
              htmlFor={rememberId}
              className="text-xs font-normal text-muted-foreground"
            >
              {t("agentSessions.dialog.remember", { tool: name })}
            </Label>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("agentSessions.dialog.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
