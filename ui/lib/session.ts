import {
  useRenown,
  useRenownAuthAsync,
  useUser,
} from "@powerhousedao/reactor-browser";
import { useEffect } from "react";
import { systemClock } from "./clock.js";
import {
  endReason,
  usedBefore,
  useLastAccount,
  type EndReason,
} from "./last-account.js";
import { credentialsChanged } from "./sign-in.js";
import { useSignInNotice } from "./sign-in-notice.js";

export type Session =
  /** The app shows: signed in, or a first run. */
  | { kind: "open" }
  /** Renown hasn't said yet, and nothing here tells. */
  | { kind: "resolving" }
  /** The login page shows in place of the app. */
  | { kind: "ended"; reason: EndReason }
  /** Another account than the last one signed in. */
  | { kind: "switched" };

const returnsFromRenown = () =>
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("user");

/**
 * Whether the app may show (04 "Expiry"). The stored record decides before
 * Renown has loaded, so an app opened after the expiry goes straight to the
 * login page. A device nobody has used keeps the first run.
 */
export function useSession(): Session {
  const auth = useRenownAuthAsync();
  const credential = useUser()?.credential;
  const notice = useSignInNotice()?.notice;
  const account = useLastAccount();
  const nowMs = systemClock.nowMs();
  const recorded = endReason(account, nowMs);

  if (auth.state === "authenticated") {
    const ranOut =
      notice?.kind === "expired" ||
      (credential?.expirationDate !== undefined &&
        Date.parse(credential.expirationDate) <= nowMs);
    if (ranOut) return { kind: "ended", reason: "expired" };
    return account && account.address !== auth.address?.toLowerCase()
      ? { kind: "switched" }
      : { kind: "open" };
  }
  if (auth.state === "resolving")
    return recorded && !returnsFromRenown()
      ? { kind: "ended", reason: recorded }
      : { kind: "resolving" };
  return usedBefore(account)
    ? { kind: "ended", reason: recorded ?? "signed-out" }
    : { kind: "open" };
}

/**
 * Follows a sign-in or sign-out in another tab. The tabs share the user Renown
 * stores, but its client reports a change only in the tab that made it.
 */
export function useOtherTabs(): void {
  const renown = useRenown();
  const held = useUser()?.credential?.id;
  useEffect(() => {
    if (!renown) return;
    const follow = async () => {
      const stored = renown.user;
      if (stored?.credential?.id === held) return;
      if (stored?.credential)
        await renown.adoptCredential(stored.credential, {
          local: stored.local,
        });
      else await renown.logout();
      credentialsChanged();
    };
    const onStorage = () => void follow().catch(() => undefined);
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [renown, held]);
}

// The sign-in the login page started, kept for the tab: in a browser the page
// leaves for Renown, and only this tells the next load how it was left.
const STARTED_KEY = "issueyard:sign-in-started";

export function startedSignIn(): EndReason | undefined {
  try {
    const reason = sessionStorage.getItem(STARTED_KEY);
    return reason === "expired" || reason === "signed-out" ? reason : undefined;
  } catch {
    return undefined;
  }
}

export function setStartedSignIn(reason: EndReason | undefined): void {
  try {
    if (reason) sessionStorage.setItem(STARTED_KEY, reason);
    else sessionStorage.removeItem(STARTED_KEY);
  } catch {
    // Without storage the app opens again without a word about it.
  }
}
