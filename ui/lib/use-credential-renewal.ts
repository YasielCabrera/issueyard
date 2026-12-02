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
    if (!response.ok) {
      return { reachable: false };
    }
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
 * "failed" when Renown has nothing newer, for the "Sign in again" banner.
 */
export function useCredentialRenewal(clock: Clock = systemClock) {
  const user = useUser();
  const renownUrl = useRenownUrl();
  const [renewal, setRenewal] = useState<{
    did: string;
    status: RenewalStatus;
  }>();
  const did = user?.local ? undefined : user?.did;
  useEffect(() => {
    const renown = getPHStore()?.renown;
    if (!did || !renownUrl || !renown?.user) {
      return;
    }
    const { address, chainId } = renown.user;
    return scheduleRenewal({
      clock,
      expiresAt: () => renown.user?.credential?.expirationDate,
      fetchLatest: () =>
        fetchLatestExpiry(renownUrl, { address, chainId }, renown.did),
      adopt: async () => {
        await renown.login(did);
      },
      onStatus: (status) => {
        setRenewal({ did, status });
      },
    });
  }, [did, renownUrl, clock]);
  return renewal && renewal.did === did ? renewal.status : "current";
}
