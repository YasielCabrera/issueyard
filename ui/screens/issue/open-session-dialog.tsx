// The "Open…" chooser of an agent session (05 "Agent sessions"): where the
// session runs, the one way to reach it from here, and what to copy. Long
// values show only under "Show details".
import {
  ExternalLink,
  Globe,
  Hash,
  Info,
  Link2,
  Server,
  SquareTerminal,
  ChevronRight,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  FolderLabel,
  HostLabel,
  SessionState,
} from "../../components/agent-mark.js";
import { CopyButton, CopyIconButton } from "../../components/copy-button.js";
import { ToolLogo } from "../../components/tool-logo.js";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Label } from "../../components/ui/label.js";
import { sameHost } from "../../../packages/agent-sessions/src/index.js";
import type { AgentSession } from "../../lib/agent-sessions.js";
import type { Place } from "../../lib/desktop-sessions.js";
import { hostName, linkDomain } from "../../lib/short-names.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import {
  directWay,
  openChoice,
  openSession,
  setOpensDirectly,
  type OpenChoice,
  type OpenWay,
} from "./agent-open.js";

/** The command or link of a session's target, to copy and run elsewhere. */
export function recipeOf(choice: OpenChoice) {
  const { target } = choice;
  if (!target) return null;
  return target.kind === "url"
    ? {
        kind: "link" as const,
        value: target.url,
        icon: Link2,
        label: t("agentSessions.copyLink"),
      }
    : {
        kind: "command" as const,
        value: target.display,
        icon: SquareTerminal,
        label: t("agentSessions.copyCommand"),
      };
}

const WAY_ICON = {
  terminal: SquareTerminal,
  tool: ExternalLink,
  browser: Globe,
} as const;

const wayText = (way: OpenWay, tool: string) =>
  way === "tool"
    ? t("agentSessions.dialog.tool", { tool })
    : t(`agentSessions.dialog.${way}`);

/** Every long value of the session in full, each with its copy icon. */
function Details(props: { id: string; values: (readonly [string, string])[] }) {
  return (
    <dl
      id={props.id}
      ref={(el) => el?.scrollIntoView({ block: "nearest" })}
      className="flex flex-col gap-3 rounded-lg bg-muted py-3 ps-3 pe-2 text-xs"
    >
      {props.values.map(([name, value]) => (
        <div key={name} className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
          <CopyIconButton
            value={value}
            label={t("agentSessions.copyValue", { value: name.toLowerCase() })}
          />
        </div>
      ))}
    </dl>
  );
}

/** "Show details" and "Hide details" of the session's full values. */
function DetailsToggle(props: {
  open: boolean;
  /** The id of the block it opens. */
  controls: string;
  onToggle: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="me-auto text-xs text-muted-foreground"
      aria-expanded={props.open}
      aria-controls={props.open ? props.controls : undefined}
      onClick={props.onToggle}
    >
      <ChevronRight
        aria-hidden
        className={cn(
          "size-3.5 transition-transform duration-150",
          props.open && "rotate-90",
        )}
      />
      {props.open ? t("common.hideDetails") : t("common.showDetails")}
    </Button>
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
  // Whether its agent still works is unknown, so say when it last did.
  const silent = session.state === "SILENT";
  // Only the tool's own way on this computer can be remembered, and only
  // when the person opens with the box ticked.
  const way = directWay(session, choice);
  const [remember, setRemember] = useState(false);
  const [detailed, setDetailed] = useState(false);
  const id = useId();
  const main = useRef<HTMLDivElement>(null);
  const here = !!place.desktop && sameHost(session.host, place.host);
  const open = () => {
    if (remember && way && session.tool)
      setOpensDirectly(session.tool, way, true);
    props.onClose();
    void openSession(session, choice, place, name);
  };
  const details = (
    [
      [t("agentSessions.computer"), session.host],
      [t("agentSessions.folder"), session.cwd],
      [
        recipe?.kind === "link"
          ? t("agentSessions.link")
          : t("agentSessions.command"),
        recipe?.value,
      ],
      [t("agentSessions.sessionId"), session.sessionId],
    ] as const
  ).flatMap(([label, value]) => (value ? [[label, value] as const] : []));
  const WayIcon = choice.way && WAY_ICON[choice.way];
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-3 wrap-anywhere sm:max-w-md"
        onOpenAutoFocus={(event) => {
          // The main button, not the first short name and its tooltip.
          event.preventDefault();
          main.current?.querySelector("button")?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          props.returnFocus?.focus();
        }}
      >
        <DialogTitle className="flex items-center gap-2.5 pe-3">
          <ToolLogo tool={session.tool} large />
          <span className="min-w-0">
            {t("agentSessions.dialog.title", { tool: name })}
          </span>
        </DialogTitle>
        {/* Scrolls on its own, so the title and Cancel stay in view. */}
        <div className="-mx-6 -mt-2 -mb-1 flex flex-col gap-3.5 overflow-y-auto scroll-edges px-6 py-1">
          <DialogDescription asChild>
            <div className="flex flex-col gap-3">
              {session.note && <p>{session.note}</p>}
              {(session.host || session.cwd || silent) && (
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs">
                  {session.host && (
                    <HostLabel host={session.host} here={here} />
                  )}
                  {session.cwd && <FolderLabel cwd={session.cwd} />}
                  {silent && (
                    <SessionState session={session} now={props.now} withTime />
                  )}
                </div>
              )}
            </div>
          </DialogDescription>
          {choice.elsewhere && recipe && (
            <p
              data-slot="open-elsewhere"
              className="flex gap-2.5 rounded-lg bg-muted px-3 py-2.5 text-sm"
            >
              <Server
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              {t(
                choice.elsewhere === "otherComputer"
                  ? "agentSessions.dialog.elsewhere"
                  : "agentSessions.dialog.browserOnly",
                {
                  host: session.host
                    ? hostName(session.host)
                    : t("agentSessions.dialog.unknownHost"),
                  kind: recipe.kind,
                },
              )}
            </p>
          )}
          {!choice.target && (
            <p
              data-slot="open-unavailable"
              className="flex gap-2.5 rounded-lg bg-muted px-3 py-2.5 text-sm"
            >
              <Info
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              {t("agentSessions.dialog.cantReopen", { tool: name })}
            </p>
          )}
          <div ref={main} className="flex flex-col gap-3.5 empty:hidden">
            {choice.way && WayIcon && (
              <div className="flex flex-col gap-2">
                <Button
                  className="h-11 w-full"
                  aria-describedby={
                    choice.way === "browser" ? `${id}-goes-to` : undefined
                  }
                  onClick={open}
                >
                  <WayIcon aria-hidden />
                  {wayText(choice.way, name)}
                </Button>
                {choice.way === "browser" && recipe && (
                  <p
                    id={`${id}-goes-to`}
                    className="text-center text-xs text-muted-foreground"
                  >
                    {t("agentSessions.dialog.goesTo", {
                      domain: linkDomain(recipe.value),
                    })}
                  </p>
                )}
              </div>
            )}
            {way && session.tool && (
              <div className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-remember`}
                  checked={remember}
                  onCheckedChange={(checked) => setRemember(checked === true)}
                />
                <Label
                  htmlFor={`${id}-remember`}
                  className="text-xs font-normal text-muted-foreground"
                >
                  {t("agentSessions.dialog.remember", { tool: name })}
                </Label>
              </div>
            )}
            {recipe && !choice.way && (
              <CopyButton
                variant="default"
                className="h-11 w-full"
                icon={recipe.icon}
                value={recipe.value}
                label={recipe.label}
              />
            )}
            {(session.sessionId || (recipe && choice.way)) && (
              <div className="flex flex-wrap gap-2 *:flex-[1_1_8.75rem]">
                {recipe && choice.way && (
                  <CopyButton
                    size="sm"
                    icon={recipe.icon}
                    value={recipe.value}
                    label={recipe.label}
                  />
                )}
                {session.sessionId && (
                  <CopyButton
                    size="sm"
                    icon={Hash}
                    value={session.sessionId}
                    label={t("agentSessions.copySessionId")}
                  />
                )}
              </div>
            )}
          </div>
          {detailed && <Details id={`${id}-details`} values={details} />}
        </div>
        <DialogFooter className="-mx-2 -mb-2 flex-row items-center justify-end">
          {details.length > 0 && (
            <DetailsToggle
              open={detailed}
              controls={`${id}-details`}
              onToggle={() => setDetailed(!detailed)}
            />
          )}
          <Button variant="ghost" size="sm" onClick={props.onClose}>
            {t("agentSessions.dialog.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
