import {
  desktopShell,
  getPHStore,
  openRenown,
} from "@powerhousedao/reactor-browser";
import { consoleLogin } from "@renown/sdk";

export type SignInOutcome =
  /** Renown issued a new credential. */
  | "renewed"
  /** Renown answered with the credential this key already had. */
  | "kept"
  /** The person didn't finish, or another attempt replaced this one. */
  | "unfinished"
  /** The browser is leaving for Renown's page. */
  | "redirected";

let underWay: AbortController | undefined;

/**
 * Signs in again through Renown, as `openRenown()` does. On the desktop it
 * also says how that ended, which `openRenown()` doesn't.
 */
export async function signInWithRenown(): Promise<SignInOutcome> {
  const shell = desktopShell();
  const store = getPHStore();
  const renown = store?.renown;
  if (!shell || !renown) {
    openRenown();
    return "redirected";
  }
  underWay?.abort(new Error("Another sign-in started."));
  const attempt = new AbortController();
  underWay = attempt;
  const before = renown.user?.credential?.id;
  try {
    const user = await consoleLogin(renown, {
      renownUrl: renown.baseUrl,
      open: (url) => shell.openExternal(url),
      signal: attempt.signal,
    });
    const client = store.reactorClient as
      | { notifyCredentialsChanged?: () => void }
      | undefined;
    client?.notifyCredentialsChanged?.();
    return user.credential?.id === before ? "kept" : "renewed";
  } catch (error) {
    if (!attempt.signal.aborted) console.warn("Sign-in not finished", error);
    return "unfinished";
  }
}
