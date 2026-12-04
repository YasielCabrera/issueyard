/**
 * Whether Renown holds a credential delegating an agent's key to a member
 * (04 "Agent identities"): `approveAgent` registers no key without one.
 */
import { DEFAULT_RENOWN_URL } from "@renown/sdk/node";

/** The Renown the desktop bootstrap published (`TICKET_LANDIA_RENOWN_URL`), else the public service. */
export function renownUrl(): string {
  return process.env.TICKET_LANDIA_RENOWN_URL || DEFAULT_RENOWN_URL;
}

export async function delegationHeld(
  address: string,
  appKey: string,
  url = renownUrl(),
): Promise<{ held: boolean; expiresAt: string | null }> {
  const endpoint = new URL("/api/auth/credential", url);
  endpoint.searchParams.set("address", address);
  endpoint.searchParams.set("chainId", "1");
  endpoint.searchParams.set("appId", appKey);
  const response = await fetch(endpoint, {
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined);
  if (!response?.ok) return { held: false, expiresAt: null };
  const body = (await response.json().catch(() => ({}))) as {
    credential?: {
      expirationDate?: string;
      credentialSubject?: { app?: string; id?: string };
    } | null;
  };
  const credential = body.credential;
  if (!credential) return { held: false, expiresAt: null };
  const expiresAt = credential.expirationDate ?? null;
  if (expiresAt && Date.parse(expiresAt) <= Date.now())
    return { held: false, expiresAt };
  return { held: true, expiresAt };
}
