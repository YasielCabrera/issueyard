// Signing out a device (04 "Devices"): the home first, then every owner.
import type { AccountMembership } from "./account.js";
import { forgetInbox } from "../screens/inbox/offline-cache.js";
import { errorCode, type IndexApi } from "./index-api.js";

/**
 * Calls `revokeDevice` on the home, which dispatches `REVOKE_DEVICE`, then on
 * each owner of the registry. A home that can't be reached stops the
 * sign-out, since the account document is the list the user sees. An owner
 * that doesn't answer is returned: the next start of any Connect of the
 * account replays the sign-out there (`registerThisDevice`). When the device
 * signed out is the one running this Connect, `forgetAddress` names the
 * signed-in address, and the inbox copies it holds for every workspace of the
 * registry are deleted (11 "Offline cache").
 */
export async function signOutDevice(input: {
  switchboardKey: string;
  homeUrl: string;
  memberships: readonly AccountMembership[];
  apiFor(url: string): IndexApi;
  forgetAddress?: string;
}): Promise<{ unreached: string[] }> {
  const home = new URL(input.homeUrl).origin;
  await input
    .apiFor(home)
    .revokeDevice({ switchboardKey: input.switchboardKey });
  if (input.forgetAddress)
    await forgetInbox(
      input.forgetAddress,
      input.memberships.map((m) => m.workspaceId),
    );
  const unreached: string[] = [];
  const owners = new Set(
    input.memberships.map((m) => new URL(m.ownerUrl).origin),
  );
  owners.delete(home);
  for (const origin of owners)
    await input
      .apiFor(origin)
      .revokeDevice({ switchboardKey: input.switchboardKey })
      .catch((error: unknown) => {
        // An owner that holds no such device has nothing to cut off.
        if (errorCode(error) !== "DEVICE_NOT_FOUND") unreached.push(origin);
      });
  return { unreached };
}
