import {
  getPHStore,
  useRenownUrl,
  useUser,
} from "@powerhousedao/reactor-browser";
import { useEffect, useState } from "react";
import { systemClock, type Clock } from "./clock.js";
import {
  scheduleRenewal,
  type LatestCredential,
  type RenewalStatus,
} from "./credential-renewal.js";

/** The expiry of the credential Renown holds for this app key, as the SDK asks for it. */
export async function fetchLatestExpiry(
  renownUrl: string,
  user: { address: string; chainId: number },
  appKey: string,
  fetchFn: typeof fetch = fetch,
): Promise<LatestCredential> {
  const url = new URL("/api/auth/credential", renownUrl);
  url.searchParams.set("address", user.address);
  url.searchParams.set("chainId", String(user.chainId));
  url.searchParams.set("connectId", appKey);
  url.searchParams.set("appId", appKey);
  try {
    const response = await fetchFn(url);
    if (response.status === 404) {
      return { reachable: true, expiresAt: undefined };
    }
    if (!response.ok) return { reachable: false };
    const body = (await response.json()) as {
      credential?: { expirationDate?: string } | null;
    };
    return { reachable: true, expiresAt: body.credential?.expirationDate };
  } catch {
    return { reachable: false };
  }
}

/**
 * Renews the signed-in user's credential before it expires, and reports
 * "failed" when Renown has nothing newer and "expired" once it has run out.
 * The status belongs to one credential: the desktop signs in again without a
 * reload and under the same DID, so only the expiry tells the new one apart.
 */
export function useCredentialRenewal(clock: Clock = systemClock) {
  const user = useUser();
  const renownUrl = useRenownUrl();
  const [renewal, setRenewal] = useState<{
    did: string;
    expiresAt: string | undefined;
    status: RenewalStatus;
  }>();
  // A timer stands still while the computer sleeps, so a returning window
  // checks the credential afresh.
  const [returns, setReturns] = useState(0);
  useEffect(() => {
    const onFocus = () => setReturns((count) => count + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  const did = user?.local ? undefined : user?.did;
  const expiresAt = user?.credential?.expirationDate;
  useEffect(() => {
    const renown = getPHStore()?.renown;
    if (!did || !renownUrl || !renown?.user) return;
    const { address, chainId } = renown.user;
    return scheduleRenewal({
      clock,
      expiresAt: () => renown.user?.credential?.expirationDate,
      fetchLatest: () =>
        fetchLatestExpiry(renownUrl, { address, chainId }, renown.did),
      adopt: async () => {
        await renown.login(did);
      },
      onStatus: (status) => setRenewal({ did, expiresAt, status }),
    });
  }, [did, expiresAt, renownUrl, clock, returns]);
  if (!renewal || renewal.did !== did || renewal.expiresAt !== expiresAt)
    return "current";
  // A clock that ran ahead reports an expiry, and can be put right again.
  const takenBack =
    renewal.status === "expired" &&
    expiresAt !== undefined &&
    Date.parse(expiresAt) > clock.nowMs();
  return takenBack ? "current" : renewal.status;
}
