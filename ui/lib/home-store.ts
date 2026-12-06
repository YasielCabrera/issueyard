// The home this browser's account lives on, when it isn't the local Switchboard
// (04 "First run", "Changing home"). Per browser: a redirect sign-in loses
// component state, and a later start needs the choice again.

const HOME_KEY = "ticket-landia:home";
const DEVICE_KEY = "ticket-landia:device-id";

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
export const chosenHome = () => read(HOME_KEY);
export const chooseHome = (url: string | undefined) => write(HOME_KEY, url);

/** The id this device gives itself in the registry, kept across starts. */
export function thisDeviceId(): string {
  const known = read(DEVICE_KEY);
  if (known) return known;
  const id = crypto.randomUUID();
  write(DEVICE_KEY, id);
  return id;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** `https` or loopback, the only URLs a home may have (04 "First run", step 5). */
export function isHomeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || LOOPBACK.has(url.hostname);
  } catch {
    return false;
  }
}

/** The same Switchboard: one origin, or two loopback URLs (a desktop's port changes between runs). */
export function sameHome(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    if (LOOPBACK.has(left.hostname) && LOOPBACK.has(right.hostname))
      return true;
    return left.origin === right.origin;
  } catch {
    return false;
  }
}
