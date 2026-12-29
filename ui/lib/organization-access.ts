import { driveText } from "../strings/drive.js";
import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { expiredBrowserSession, sessionAddress } from "./browser-profile.js";
import {
  pairOwner,
  publicOwner,
  savedOrganization,
  type Organization,
} from "./organization-owner.js";
import type { IndexApi } from "./index-api.js";

const removed = driveText("drive.access.removed");
const changed = driveText("drive.access.changed");
const event = "issueyard-membership-change";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(event, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(event, notify);
  };
}

/** Record a confirmed removal without touching the drive, credentials or
 * pending work. An unanswered request or UNKNOWN cannot add or erase it. */
export function accessKey(address: string, owner: Organization) {
  return (
    "issueyard:removed:v1:" +
    JSON.stringify([
      address.toLowerCase(),
      owner.origin,
      owner.appKey,
      owner.workspaceId,
      owner.driveId,
    ])
  );
}

export function recordAccess(
  key: string,
  previous: string | null,
  state: string,
) {
  if (state === "REMOVED" || state === "DELETED") {
    localStorage.setItem(key, crypto.randomUUID());
  } else if (
    state === "MEMBER" &&
    previous !== null &&
    localStorage.getItem(key) === previous
  ) {
    // An older success cannot undo a newer removal observed in another tab.
    localStorage.removeItem(key);
  } else return;
  window.dispatchEvent(new Event(event));
}

type Check = { owner: Organization } & (
  | { state: "verified"; api?: IndexApi }
  | { state: "unavailable" }
  | { state: "blocked"; reason: string }
);

/** Runs above the workspace loader on both browser surfaces. A previously
 * removed member must not see even a cached shell or preview on a cold start.
 * Desktop continues to reconcile memberships with its local Switchboard. */
export function useOrganizationAccess(address?: string, driveId?: string) {
  const organization = useMemo(() => {
    if (!address || !driveId) return;
    try {
      return savedOrganization(address, driveId);
    } catch {
      return null;
    }
  }, [address, driveId]);
  const key =
    organization && address ? accessKey(address, organization) : undefined;
  const denied = useSyncExternalStore(
    subscribe,
    () => !!key && localStorage.getItem(key) !== null,
    () => false,
  );
  const [result, setResult] = useState<Check>();
  const [attempt, setAttempt] = useState(0);
  const [online, setOnline] = useState(
    () => typeof navigator !== "undefined" && navigator.onLine,
  );
  useEffect(() => {
    if (!key) return;
    const network = () => {
      setOnline(navigator.onLine);
      setResult((last) => (last?.state === "blocked" ? last : undefined));
    };
    network();
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    return () => {
      window.removeEventListener("online", network);
      window.removeEventListener("offline", network);
    };
  }, [key]);

  useEffect(() => {
    if (!online || !organization || !address || !key) return;
    let active = true;
    const current = () => active && sessionAddress() === address;
    let timer: ReturnType<typeof setTimeout>;
    // Lists reload when their client changes, so later checks keep the first.
    let verified: Check | undefined;
    // A failed request cannot revoke access or clear a previously confirmed
    // refusal. Keep local work available during a temporary API outage.
    const unavailable = () =>
      setResult((last) =>
        last?.owner === organization && last.state === "blocked"
          ? last
          : { owner: organization, state: "unavailable" },
      );
    const check = async () => {
      try {
        if (!current() || expiredBrowserSession()) {
          if (current()) unavailable();
          return;
        }
        const before = localStorage.getItem(key);
        const identity = await publicOwner(organization.origin);
        if (!current()) return;
        if (
          identity.appKey !== organization.appKey ||
          identity.trustedTeamMode
        ) {
          setResult({ owner: organization, state: "blocked", reason: changed });
          return;
        }
        const { api } = await pairOwner(
          organization,
          { address, current },
          ambientRenownTokenProvider,
          fetch,
          identity.primaryDriveScope ? organization.driveId : undefined,
          identity,
        );
        const { state } = await api.membershipStatus({
          workspaceId: organization.workspaceId,
          driveId: organization.driveId,
        });
        if (!current()) return;
        if (state === "REMOVED" || state === "DELETED") {
          setResult({ owner: organization, state: "blocked", reason: removed });
          try {
            recordAccess(key, before, state);
          } catch {
            // Even with a full browser store, close this view immediately.
          }
          return;
        }
        if (state !== "MEMBER") {
          unavailable();
          return;
        }
        recordAccess(key, before, state);
        if (
          verified?.state !== "verified" ||
          !!verified.api !== !!identity.primaryDriveScope
        )
          verified = {
            owner: organization,
            state: "verified",
            api: identity.primaryDriveScope ? api : undefined,
          };
        setResult(verified);
      } catch (error) {
        if (!current()) return;
        if (error instanceof Error && error.name === "OwnerVersionError") {
          setResult({
            owner: organization,
            state: "blocked",
            reason: error.message,
          });
        } else unavailable();
      } finally {
        if (current()) timer = setTimeout(() => void check(), 30000);
      }
    };
    void check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [organization, key, address, online, attempt]);
  const match = result?.owner === organization ? result : undefined;
  const blocked =
    organization === null
      ? driveText("drive.access.reopen")
      : denied
        ? removed
        : match?.state === "blocked"
          ? match.reason
          : undefined;
  const verified = !blocked && online && match?.state === "verified";
  return {
    organization,
    blocked,
    api: verified ? match.api : undefined,
    verified,
    unavailable: online && match?.state === "unavailable",
    online,
    recheck: () => setAttempt((n) => n + 1),
  };
}
export type OrganizationAccess = ReturnType<typeof useOrganizationAccess>;
