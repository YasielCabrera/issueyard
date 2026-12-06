// Whether the Switchboard that owns the open workspace answers. A desktop
// replicates a hosted workspace and can read and write it offline, but its
// attachment bytes live on the owner (02 "Attachments"), so attaching waits
// for the owner.
import { useEffect, useState } from "react";
import type { AccountMembership } from "./account.js";
import { canReach } from "./first-run.js";
import { sameHome } from "./home-store.js";

const PROBE_MS = 15_000;

/**
 * The owner's URL when the drive is a workspace this Switchboard replicates:
 * the account lists it with an owner other than the local Switchboard.
 */
export function replicaOwnerUrl(
  memberships: readonly AccountMembership[],
  driveId: string,
  localOrigin: string | undefined,
): string | undefined {
  if (!localOrigin) return undefined;
  const owner = memberships.find(
    (membership) => membership.driveId === driveId,
  )?.ownerUrl;
  return owner && !sameHome(owner, localOrigin) ? owner : undefined;
}

/** True while the owner answers, and always true with no owner to ask. */
export function useOwnerReachable(ownerUrl: string | undefined): boolean {
  const [reachable, setReachable] = useState(true);
  useEffect(() => {
    if (!ownerUrl) return;
    let live = true;
    const probe = () =>
      void canReach(`${ownerUrl.replace(/\/+$/, "")}/health`).then(
        (answered) => live && setReachable(answered),
      );
    probe();
    const timer = setInterval(probe, PROBE_MS);
    window.addEventListener("online", probe);
    window.addEventListener("offline", probe);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("online", probe);
      window.removeEventListener("offline", probe);
    };
  }, [ownerUrl]);
  return !ownerUrl || reachable;
}
