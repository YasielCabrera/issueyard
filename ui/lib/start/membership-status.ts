// Owner: lane L1a. For each membership asks the owner's `membershipStatus`: `REMOVED` and `DELETED` are shown to the person, the home forgets the membership and the local Switchboard drops its replica (04 "Removing a member", 04-13).
import { toast } from "sonner";
import { t } from "../../strings/index.js";
import type { StartTask } from "./context.js";

export const checkMembershipStatus: StartTask = async (context) => {
  for (const membership of context.memberships) {
    const status = await context
      .apiFor(membership.ownerUrl)
      .membershipStatus({
        workspaceId: membership.workspaceId,
        driveId: membership.driveId,
      })
      .catch(() => undefined);
    if (status?.state !== "REMOVED" && status?.state !== "DELETED") continue;
    toast(
      t(
        status.state === "REMOVED"
          ? "members.status.removed"
          : "members.status.deleted",
        { name: membership.name },
      ),
    );
    if (context.current && !context.current()) return;
    const { workspaceId, driveId, ownerUrl, id: membershipId } = membership;
    const removed = await context.api
      .removeMembership({ workspaceId, driveId, ownerUrl, membershipId })
      .then(
        () => true,
        () => false,
      );
    if (!removed || (context.current && !context.current())) continue;
    await context.local?.detachReplica({ driveId }).catch(() => undefined);
  }
};
