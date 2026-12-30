// The home this browser's account lives on, when it isn't the local Switchboard
// (04 "First run", "Changing home"). Per browser: a redirect sign-in loses
// component state, and a later start needs the choice again.

import { browserProfile, sessionAddress, userKey } from "./browser-profile.js";
const HOME_KEY = "issueyard:home";
const DEVICE_KEY = "issueyard:device-id";

function read(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function write(key: string, value: string | undefined) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Without storage the next start asks again.
  }
}

/** The home URL the user chose, or undefined for "This device only". */
export function chosenHome() {
  const chosen = read(userKey(HOME_KEY));
  if (chosen || !browserProfile()) return chosen;
  try {
    return sessionStorage.getItem(HOME_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}
export function chooseHome(url: string | undefined) {
  if (browserProfile()) {
    try {
      if (url && !sessionAddress()) sessionStorage.setItem(HOME_KEY, url);
      else sessionStorage.removeItem(HOME_KEY);
    } catch {
      /* this tab will ask again after the redirect */
    }
    if (!sessionAddress()) return;
  }
  write(userKey(HOME_KEY), url);
}
export function finishHomeSelection() {
  if (!browserProfile() || !sessionAddress()) return;
  try {
    if (sessionStorage.getItem(HOME_KEY)) chooseHome(chosenHome());
  } catch {
    /* keep the verified operator configuration */
  }
}

/** The id this device gives itself in the registry, kept across starts. */
export function thisDeviceId(): string {
  const known = read(userKey(DEVICE_KEY));
  if (known) return known;
  const id = crypto.randomUUID();
  write(userKey(DEVICE_KEY), id);
  return id;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

const isLoopback = (url: string) => LOOPBACK.has(new URL(url).hostname);

/**
 * A desktop's Switchboard names itself by its loopback address. On another
 * device, such as a phone that reached it through Tailscale, that address
 * means the home the device chose.
 */
export function seenFromHere(url: string): string {
  if (!browserProfile() || !isHomeUrl(url) || !isLoopback(url)) return url;
  const home = chosenHome();
  return home && isHomeUrl(home) && !isLoopback(home)
    ? new URL(home).origin
    : url;
}

/** `https` or loopback, the only URLs a home may have (04 "First run", step 5). */
export function isHomeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && LOOPBACK.has(url.hostname)))
    );
  } catch {
    return false;
  }
}

/** The same Switchboard: one origin, or two loopback URLs (a desktop's port changes between runs). */
export function sameHome(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    if (
      !browserProfile() &&
      LOOPBACK.has(left.hostname) &&
      LOOPBACK.has(right.hostname)
    )
      return true;
    return left.origin === right.origin;
  } catch {
    return false;
  }
}

const accountKey = (address: string) =>
  `issueyard:account-document:${address.toLowerCase()}`;
export const accountDocument = (address: string) => read(accountKey(address));
/** Only a signed-in response from the selected home can select among old copies. */
export function rememberAccount(account: {
  address: string;
  documentId: string;
}) {
  if (account.address && account.documentId)
    write(accountKey(account.address), account.documentId);
}
