/**
 * The origin an invitation may name as its owner: `https`, or `127.0.0.1`
 * on either scheme (14 §5). Anything else is undefined, so the app never
 * contacts it.
 */
export function ownerOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  const loopback =
    url.hostname === "127.0.0.1" &&
    (url.protocol === "http:" || url.protocol === "https:");
  return url.protocol === "https:" || loopback ? url.origin : undefined;
}

/** `ticket-landia://invite/<token>?owner=<owner URL>`, which the desktop app opens (04 "Invitations", step 2). */
export const desktopLink = (token: string, owner: string) =>
  `ticket-landia://invite/${encodeURIComponent(token)}?owner=${encodeURIComponent(owner)}`;
