import {
  desktopShell,
  getPHStore,
  logout,
  openRenown,
} from "@powerhousedao/reactor-browser";
import { consoleLogin } from "@renown/sdk";
import { markSignedOut } from "./last-account.js";

export type SignInOutcome =
  /** Renown issued a new credential. */
  | "renewed"
  /** Renown answered with the credential this key already had. */
  | "kept"
  /** Renown didn't confirm the sign-in. */
  | "unfinished"
  /** The person canceled, or another attempt replaced this one. */
  | "canceled"
  /** The browser is leaving for Renown's page. */
  | "redirected";

/** Has the reactor sync again with the credential Renown holds now. */
export function credentialsChanged(): void {
  const client = getPHStore()?.reactorClient as
    | { notifyCredentialsChanged?: () => void }
    | undefined;
  client?.notifyCredentialsChanged?.();
}

let underWay: { attempt: AbortController; url?: string } | undefined;

/**
 * Signs in again through Renown, as `openRenown()` does. On the desktop it
 * also says how that ended, which `openRenown()` doesn't.
 */
export async function signInWithRenown(
  options: { sessionEnded?: boolean } = {},
): Promise<SignInOutcome> {
  const shell = desktopShell();
  const store = getPHStore();
  const renown = store?.renown;
  if (!shell || !renown) {
    // Connect ignores a sign-in that comes back as the user it still stores,
    // and would keep that user's old credential.
    if (options.sessionEnded) await store?.renown?.logout();
    openRenown();
    return "redirected";
  }
  cancelSignIn();
  const attempt = new AbortController();
  const current: typeof underWay = { attempt };
  underWay = current;
  const before = renown.user?.credential?.id;
  try {
    const user = await consoleLogin(renown, {
      renownUrl: renown.baseUrl,
      open: (url) => {
        current.url = url;
        return shell.openExternal(url);
      },
      signal: attempt.signal,
    });
    credentialsChanged();
    return user.credential?.id === before ? "kept" : "renewed";
  } catch (error) {
    if (attempt.signal.aborted) return "canceled";
    console.warn("Sign-in not finished", error);
    return "unfinished";
  } finally {
    if (underWay === current) underWay = undefined;
  }
}

/** Stops waiting for the sign-in under way on the desktop. */
export function cancelSignIn(): void {
  underWay?.attempt.abort(new Error("The sign-in was canceled."));
  underWay = undefined;
}

/** Opens Renown's page for the sign-in under way again, for a person who closed it. */
export function reopenSignInPage(): void {
  if (underWay?.url) void desktopShell()?.openExternal(underWay.url);
}

/** Signs out, so that the login page says so instead of naming an expiry. */
export async function signOut(): Promise<void> {
  markSignedOut();
  await logout();
}
