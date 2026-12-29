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
