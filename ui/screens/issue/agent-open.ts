/**
 * How "Open…" reaches an agent's session from where the page runs (05
 * "Agent sessions"): any page opens an https link in a browser, the desktop
 * app opens anything else on the computer the session runs on, and
 * otherwise the person copies what to run there. Whether to skip the
 * chooser is a choice per tool and way, kept in this browser only.
 */
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  openTarget,
  sameHost,
  sessionLinkKind,
  type AgentSessionRow,
  type ReadAs,
  type OpenTarget,
} from "../../../packages/agent-sessions/src/index.js";
import type { Place } from "../../lib/desktop-sessions.js";
import { failureToast } from "../../components/failure-toast.js";
import { plainSentence, rawError } from "../../lib/errors.js";
import { t } from "../../strings/index.js";

export type OpenWay = "terminal" | "tool" | "browser";

export type OpenChoice = {
  target: OpenTarget | null;
  /** How Open reaches the session from here; null when it can't. */
  way: OpenWay | null;
  /** Why it can't, when there is something to copy and run elsewhere. */
  elsewhere: "otherComputer" | "browser" | null;
};

function isHttps(target: OpenTarget): boolean {
  if (target.kind !== "url") return false;
  try {
    return new URL(target.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function openChoice(
  session: ReadAs<AgentSessionRow>,
  place: Place,
): OpenChoice {
  const target = openTarget(session);
  if (!target) return { target, way: null, elsewhere: null };
  if (isHttps(target)) return { target, way: "browser", elsewhere: null };
  if (place.desktop && sameHost(session.host, place.host))
    return {
      target,
      way: target.kind === "command" ? "terminal" : "tool",
      elsewhere: null,
    };
  return {
    target,
    way: null,
    elsewhere: place.desktop ? "otherComputer" : "browser",
  };
}

/** Opens the session the way `choice` says, with a toast either way. */
export async function openSession(
  session: ReadAs<AgentSessionRow>,
  choice: OpenChoice,
  place: Place,
  tool: string,
): Promise<void> {
  const { target, way } = choice;
  if (!target || !way) return;
  if (!place.desktop) {
    if (target.kind !== "url") return;
    window.open(target.url, "_blank", "noopener,noreferrer");
    toast(t("agentSessions.opening.browser"));
    return;
  }
  toast(
    way === "terminal"
      ? t("agentSessions.opening.terminal", { tool })
      : way === "tool"
        ? t("agentSessions.opening.tool", { tool })
        : t("agentSessions.opening.browser"),
  );
  const where = { tool: session.tool ?? null, host: session.host ?? null };
  try {
    await place.desktop.openAgentSession(
      target.kind === "url"
        ? { ...where, sessionId: null, cwd: null, url: target.url }
        : {
            ...where,
            sessionId: session.sessionId ?? null,
            cwd: target.cwd,
            url: null,
          },
    );
  } catch (error) {
    // The shell names the folder after a colon; the reason reads without it.
    const reason = rawError(error).replace(/: \S*[\\/].*$/, ".");
    failureToast(
      t("agentSessions.openFailed"),
      plainSentence(reason) ? reason : error,
    );
  }
}

/**
 * The way "Open…" may take without asking: the tool's own, which is its
 * resume command or its app's thread link, opened on this computer. Never
 * an https link, which could lead anywhere. Null when the choice has none.
 */
export type DirectWay = "command" | "link";

export function directWay(
  session: Pick<AgentSessionRow, "tool">,
  choice: OpenChoice,
): DirectWay | null {
  const { target } = choice;
  if (!target || (choice.way !== "terminal" && choice.way !== "tool"))
    return null;
  if (target.kind === "command") return "command";
  return sessionLinkKind(target.url, session.tool) === "app" ? "link" : null;
}

// Entries are `<tool> <way>`; the earlier key held bare tool names.
const OPEN_DIRECTLY = "issueyard.agentSessions.openDirectly.byWay";
const listeners = new Set<() => void>();

const entryOf = (tool: string, way: DirectWay) => `${tool} ${way}`;

function remembered(): string[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(OPEN_DIRECTLY) ?? "[]",
    );
    return Array.isArray(value)
      ? value.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

/** Whether "Open…" opens the tool's sessions this way without the chooser. */
export const opensDirectly = (
  tool: string | null | undefined,
  way: DirectWay | null,
) => !!tool && !!way && remembered().includes(entryOf(tool, way));

export function setOpensDirectly(tool: string, way: DirectWay, on: boolean) {
  const entry = entryOf(tool, way);
  const rest = remembered().filter((v) => v !== entry);
  try {
    localStorage.setItem(
      OPEN_DIRECTLY,
      JSON.stringify(on ? [...rest, entry] : rest),
    );
  } catch {
    // Storage refused: the chooser keeps asking.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useOpensDirectly(
  tool: string | null | undefined,
  way: DirectWay | null,
): boolean {
  return useSyncExternalStore(
    subscribe,
    () => opensDirectly(tool, way),
    () => false,
  );
}
