// The account last signed in on this device, kept so that the login page
// (12 §5.12) can say whose session ended and why. Renown clears its stored
// user for an expired credential, a sign-out and a revocation alike, often
// before the first screen renders, so its absence alone gives no reason.
// index.html reads this record too, before any script loads.
import { useSyncExternalStore } from "react";
import { lastWorkspace } from "./links.js";

export type LastAccount = {
  /** The lowercase wallet address. */
  address: string;
  name?: string;
  /** The name of the workspace last open. */
  workspace?: string;
  /** When the sign-in runs out, as ISO 8601. */
  expiresAt?: string;
  /** The person signed out themselves. */
  signedOut?: boolean;
};

export type EndReason = "expired" | "signed-out";

const KEY = "issueyard:last-account";
const listeners = new Set<() => void>();

function readText(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function parse(text: string | null): LastAccount | undefined {
  if (!text) return undefined;
  try {
    const value = JSON.parse(text) as LastAccount | null;
    return typeof value?.address === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

function write(account: LastAccount | undefined) {
  try {
    if (account) localStorage.setItem(KEY, JSON.stringify(account));
    else localStorage.removeItem(KEY);
  } catch {
    // Without storage the login page shows no account.
  }
  for (const listener of [...listeners]) listener();
}

/** Records the signed-in account. A name or workspace not known yet keeps the one recorded for the same address. */
export function rememberAccount(account: Omit<LastAccount, "signedOut">) {
  const known = parse(readText());
  const same = known?.address === account.address ? known : undefined;
  write({
    address: account.address,
    name: account.name ?? same?.name,
    workspace: account.workspace ?? same?.workspace,
    expiresAt: account.expiresAt,
  });
}

export function markSignedOut() {
  const known = parse(readText());
  if (known) write({ ...known, signedOut: true });
}

export const forgetAccount = () => write(undefined);

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The account last signed in on this device; undefined while prerendering. */
export function useLastAccount(): LastAccount | undefined {
  return parse(useSyncExternalStore(subscribe, readText, () => null));
}

/** Why the session of `account` ended, or undefined while it should still hold. */
export function endReason(
  account: LastAccount | undefined,
  nowMs: number,
): EndReason | undefined {
  if (account?.signedOut) return "signed-out";
  if (account?.expiresAt && Date.parse(account.expiresAt) <= nowMs)
    return "expired";
  return undefined;
}

/** Whether someone has used a workspace here, also with a build that kept no account. */
export const usedBefore = (account: LastAccount | undefined) =>
  account !== undefined || lastWorkspace() !== undefined;
