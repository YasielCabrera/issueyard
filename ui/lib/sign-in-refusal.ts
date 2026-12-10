// Desktop Connect lists its drives on the local Switchboard (02 "Read path"),
// which refuses a caller without a valid token (`requireAuthenticatedCaller`,
// 14 §3). Core then puts its own gate over every route. Before sign-in that
// gate covers the first-run page, which is where a desktop signs in (04 "First
// run"). After sign-in it says "This account is not allowed here", although
// the only token this Switchboard refuses from its own user is one whose
// credential it can no longer verify, an expired one (04 "Expiry"). So the
// refusal is dropped either way: the first run signs the person in, or the
// "Sign in again" banner asks them to. The drives are listed again once
// Renown reports a sign-in, as core's gate would have done.
import { relistAppDrives } from "@powerhousedao/connect-core/runtime";
import {
  ensurePHStore,
  setBackendAuth,
  subscribePHStore,
  type PHStore,
} from "@powerhousedao/reactor-browser";
import { useSyncExternalStore } from "react";

type Renown = {
  user?: unknown;
  on(event: "user", listener: (user: unknown) => void): () => void;
};

let installed = false;
/** The Switchboard refused the signed-in user's token. */
let refusedSignedIn = false;
const listeners = new Set<() => void>();

function setRefusedSignedIn(value: boolean) {
  if (refusedSignedIn === value) return;
  refusedSignedIn = value;
  for (const listener of listeners) listener();
}

export function letFirstRunOwnSignIn(
  given?: PHStore,
  relist: () => Promise<void> = relistAppDrives,
): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const store = given ?? ensurePHStore();
  let dropped = false;
  let watched: Renown | undefined;
  let unwatch: (() => void) | undefined;
  const renown = () => store.renown as Renown | null | undefined;

  const relistOnSignIn = () => {
    if (!dropped || !renown()?.user) return;
    dropped = false;
    setRefusedSignedIn(false);
    relist().catch(() => undefined);
  };
  const watchRenown = () => {
    const current = renown() ?? undefined;
    if (current === watched) return;
    unwatch?.();
    watched = current;
    unwatch = current?.on("user", relistOnSignIn);
    relistOnSignIn();
  };
  const drop = () => {
    if (!store.backendAuth) return;
    dropped = true;
    setRefusedSignedIn(Boolean(renown()?.user));
    setBackendAuth(undefined);
  };

  subscribePHStore(store, drop, "backendAuth");
  subscribePHStore(store, watchRenown, "renown");
  drop();
  watchRenown();
}

/** True while the Switchboard refuses the signed-in user's token. */
export function useSignInRefused(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => refusedSignedIn,
    () => false,
  );
}

/** For tests: lets the next `letFirstRunOwnSignIn` install again. */
export function resetSignInRefusal(): void {
  installed = false;
  setRefusedSignedIn(false);
}
