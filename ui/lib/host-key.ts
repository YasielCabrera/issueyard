// The desktop Switchboard's own key after the first run (15 "Desktop
// bootstrap", step 8). Renown signs it for 7 days, and without it the
// Switchboard signs as nobody: new issues get no number and no change the
// server makes for a person goes through.
import { useEffect, useState } from "react";
import { t } from "../strings/index.js";
import { systemClock } from "./clock.js";
import { hostKey } from "./first-run.js";
import { IndexApiError } from "./index-api.js";

/** A Renown page a person has to approve a key on. */
export type RenownPage = {
  /** Whose key it approves: an agent's, or the Switchboard's own. */
  key: "agent" | "server";
  /** Opens the page again, for a person who closed it. */
  reopen: () => void;
};

/** How a caller follows an approval in Renown, and stops waiting for it. */
export type RenownWatch = {
  onPage?: (page: RenownPage) => void;
  signal?: AbortSignal;
};

export const RENOWN_POLL_MS = 1000;

export function showRenownPage(
  key: RenownPage["key"],
  url: string,
  openWindow: (url: string) => void,
  watch?: RenownWatch,
): void {
  const reopen = () => openWindow(url);
  reopen();
  watch?.onPage?.({ key, reopen });
}

const approvedListeners = new Set<() => void>();

/** Has the owner approve the Switchboard's own key, and resolves once they did. */
export async function approveHostKey(
  deps: {
    origin: string;
    token: () => Promise<string | undefined>;
    openWindow: (url: string) => void;
    fetchFn?: typeof fetch;
  },
  watch?: RenownWatch,
): Promise<void> {
  let action: "start" | "status" = "start";
  let shown: string | undefined;
  for (;;) {
    watch?.signal?.throwIfAborted();
    const token = await deps.token();
    const result = token
      ? await hostKey(deps.origin, token, action, deps.fetchFn)
      : { kind: "failed" as const, reason: "no token" };
    if (result.kind === "delegated") {
      for (const listener of approvedListeners) listener();
      return;
    }
    if (result.kind === "unfinished" && result.reason === "wrong-address")
      throw new Error(t("settings.agents.otherWallet"));
    if (result.kind === "unfinished" && result.reason === "timed-out")
      throw new Error(t("settings.agents.renownTimedOut"));
    if (result.kind !== "pending")
      throw new IndexApiError(
        "SERVER_SIGNED_OUT",
        result.kind === "failed" ? result.reason : result.kind,
      );
    if (result.approveUrl !== shown) {
      shown = result.approveUrl;
      showRenownPage("server", shown, deps.openWindow, watch);
    }
    action = "status";
    await new Promise((resolve) => setTimeout(resolve, RENOWN_POLL_MS));
  }
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * How long after the app opened or the person signed in a lapse still counts
 * as found at the start. The first run approves the key right after the
 * sign-in, so each week it runs out just after the sign-in does.
 */
const START_MS = 10 * MINUTE_MS;

/**
 * Whether the Switchboard's own key needs the signed-in owner's approval, and
 * whether that came up `atStart` or while the person was at work. The
 * Switchboard decides: an answer other than a missing approval, such as the
 * one for an account that doesn't own the install, counts as no need.
 */
export function useHostKeyLapse(
  origin: string | undefined,
  token: () => Promise<string | undefined>,
  /** Names the sign-in; undefined while nobody is signed in. */
  session: string | undefined,
): { atStart: boolean } | undefined {
  const [lapse, setLapse] = useState<{ atStart: boolean }>();
  useEffect(() => {
    if (!origin || !session) return;
    let current = true;
    let latest = 0;
    const startedMs = systemClock.nowMs();
    let cancelTimer: (() => void) | undefined;
    const check = async () => {
      const run = ++latest;
      const held = await token();
      const result = held ? await hostKey(origin, held, "status") : undefined;
      if (!current || run !== latest) return;
      const atStart = systemClock.nowMs() - startedMs < START_MS;
      const lapsed =
        result?.kind === "none" ||
        result?.kind === "pending" ||
        result?.kind === "unfinished";
      if (lapsed) setLapse((known) => known ?? { atStart });
      else if (result?.kind === "delegated") setLapse(undefined);
      const left =
        result?.kind === "delegated" && result.expiresAt
          ? Date.parse(result.expiresAt) - systemClock.nowMs()
          : HOUR_MS;
      cancelTimer?.();
      cancelTimer = systemClock.after(
        Math.min(Math.max(left, MINUTE_MS), HOUR_MS),
        recheck,
      );
    };
    const recheck = () => void check();
    recheck();
    // Timers stand still while the computer sleeps.
    window.addEventListener("focus", recheck);
    approvedListeners.add(recheck);
    return () => {
      current = false;
      cancelTimer?.();
      window.removeEventListener("focus", recheck);
      approvedListeners.delete(recheck);
      setLapse(undefined);
    };
  }, [origin, token, session]);
  return lapse;
}
