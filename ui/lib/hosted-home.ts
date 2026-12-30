import { driveText } from "../strings/drive.js";
import { useEffect, useState } from "react";
import { chosenHome, isHomeUrl } from "./home-store.js";
import { IndexApiError } from "./index-api.js";
import { originOf } from "./organization-owner.js";

export type HostSettings = { homeUrl: string; appKey?: string };
export async function readHostedSettings(
  fetchFn = fetch,
): Promise<HostSettings | undefined> {
  const response = await fetchFn("/home.json", {
    cache: "no-cache",
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  }).catch(() => {
    throw new IndexApiError("NETWORK", driveText("drive.home.unreachable"));
  });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(driveText("drive.home.load"));
  if (!response.headers.get("content-type")?.includes("application/json"))
    return undefined;
  const body = (await response.json()) as Partial<HostSettings> | null;
  if (body === null) return undefined;
  if (
    typeof body.homeUrl !== "string" ||
    (body.appKey !== undefined &&
      (typeof body.appKey !== "string" || !body.appKey.trim()))
  )
    throw new Error(driveText("drive.home.invalid"));
  return { homeUrl: originOf(body.homeUrl), appKey: body.appKey };
}
let settings: Promise<HostSettings | undefined> | undefined;
export function hostedSettings() {
  return (settings ??= readHostedSettings().catch((error: unknown) => {
    settings = undefined;
    throw error;
  }));
}
export function useHostedHome(enabled: boolean) {
  const [home, setHome] = useState<HostSettings | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void hostedSettings().then(
      (result) => {
        if (current) {
          setFailed(false);
          setHome(result ?? null);
        }
      },
      () => {
        if (current) {
          setFailed(true);
          setHome(null);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [enabled]);
  const chosen = enabled ? chosenHome() : undefined;
  return {
    failed: enabled && failed,
    loading: enabled && !chosen && home === undefined,
    origin:
      chosen && isHomeUrl(chosen) ? new URL(chosen).origin : home?.homeUrl,
    configured: home,
  };
}
