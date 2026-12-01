// The desktop first run (04 "First run", 15 "Desktop bootstrap"): where the
// local Switchboard is, whether Renown can be reached, and the install claim.

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * The local Switchboard's origin, read from the runtime config's first remote
 * default drive (`useDefaultDrivesUrl()`), which the desktop host fills from
 * the Switchboard member's outputs and so follows `--switchboard-port`.
 * Powerhouse writes that URL with `localhost`; every desktop URL uses
 * `127.0.0.1` (14 §2), and the Switchboard binds only that address.
 * Undefined when the drive isn't on loopback: then this Connect is not a
 * desktop and has no install to claim.
 */
export function localSwitchboardOrigin(
  defaultDrivesUrl: string | undefined,
): string | undefined {
  if (!defaultDrivesUrl) return undefined;
  let url: URL;
  try {
    url = new URL(defaultDrivesUrl);
  } catch {
    return undefined;
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) return undefined;
  url.hostname = "127.0.0.1";
  return url.origin;
}

/**
 * Whether `url` answers at all. An opaque response is enough, so the probe
 * works across origins without CORS; only a network failure counts as no.
 */
export async function canReach(
  url: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  try {
    await fetchFn(url, {
      mode: "no-cors",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return true;
  } catch {
    return false;
  }
}

export type ClaimResult =
  /** The address is the admin now, without a restart. */
  | { kind: "claimed" }
  /** The record is written; the admin takes effect at the next start. */
  | { kind: "restart" }
  /** Another address claimed this install. */
  | { kind: "taken"; owner: string | undefined }
  | { kind: "failed"; reason: string };

/** `POST /api/ticket-landia/bootstrap/claim` with the user's bearer token. */
export async function claimInstall(
  switchboardOrigin: string,
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<ClaimResult> {
  let response: Response;
  try {
    response = await fetchFn(
      `${switchboardOrigin}/api/ticket-landia/bootstrap/claim`,
      { method: "POST", headers: { authorization: `Bearer ${token}` } },
    );
  } catch (error) {
    return { kind: "failed", reason: String(error) };
  }
  const body = (await response.json().catch(() => undefined)) as
    | { restart?: boolean; error?: { code?: string; owner?: string } }
    | undefined;
  if (response.ok)
    return body?.restart ? { kind: "restart" } : { kind: "claimed" };
  if (body?.error?.code === "INSTALL_CLAIMED") {
    return { kind: "taken", owner: body.error.owner };
  }
  return {
    kind: "failed",
    reason: `${response.status} ${body?.error?.code ?? ""}`.trim(),
  };
}

const CLAIMED_KEY = "ticket-landia:claimed";

/**
 * Whether this browser already saw `address` claim the install at
 * `switchboardOrigin`. A later start skips the claim, which needs the
 * Switchboard to verify a token, and that needs Renown unless the
 * Switchboard keeps credentials (Q23).
 */
export function claimedHere(switchboardOrigin: string, address: string) {
  try {
    return (
      localStorage.getItem(CLAIMED_KEY) ===
      `${switchboardOrigin}|${address.toLowerCase()}`
    );
  } catch {
    return false;
  }
}

export function rememberClaim(switchboardOrigin: string, address: string) {
  try {
    localStorage.setItem(
      CLAIMED_KEY,
      `${switchboardOrigin}|${address.toLowerCase()}`,
    );
  } catch {
    // Without storage the next start claims again, which is idempotent.
  }
}
