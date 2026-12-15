/**
 * Reopening an agent's session from the desktop app (05 "Agent sessions"):
 * the shell's `thisHost` and `openAgentSession`
 * (hosts/desktop/shell/src/agent_session.rs). A browser has neither.
 */
import { useEffect, useState } from "react";

export type OpenSessionInput = {
  tool: string | null;
  sessionId: string | null;
  cwd: string | null;
  url: string | null;
  /** The computer the session runs on; the shell refuses anything but an https link when it isn't this one. */
  host: string | null;
};

export type SessionOpener = {
  /** This computer's name, as an agent's bridge reports its own. */
  thisHost: () => Promise<string>;
  /** Rejects with a sentence a person can read. */
  openAgentSession: (input: OpenSessionInput) => Promise<void>;
};

type Scope = { phDesktop?: Partial<SessionOpener> };

/** The shell's session functions, or undefined outside the desktop app. */
export function desktopSessions(
  scope: Scope = globalThis as never,
): SessionOpener | undefined {
  const bridge = scope.phDesktop;
  if (
    typeof bridge?.thisHost !== "function" ||
    typeof bridge.openAgentSession !== "function"
  )
    return undefined;
  return bridge as SessionOpener;
}

/** Where the page runs: the desktop app and its computer's name, or a browser. */
export type Place =
  | { desktop: SessionOpener; host: string | null }
  | { desktop: null; host: null };

const hosts = new WeakMap<SessionOpener, Promise<string | null>>();

/** The page's place; undefined while the desktop app looks up its name. */
export function usePlace(): Place | undefined {
  const desktop = desktopSessions();
  const [host, setHost] = useState<{
    of: SessionOpener;
    name: string | null;
  }>();
  useEffect(() => {
    if (!desktop) return;
    let asked = hosts.get(desktop);
    if (!asked) {
      asked = desktop.thisHost().then(
        (name) => name || null,
        () => null,
      );
      hosts.set(desktop, asked);
    }
    let live = true;
    void asked.then((name) => live && setHost({ of: desktop, name }));
    return () => {
      live = false;
    };
  }, [desktop]);
  if (!desktop) return { desktop: null, host: null };
  if (host?.of !== desktop) return undefined;
  return { desktop, host: host.name };
}
