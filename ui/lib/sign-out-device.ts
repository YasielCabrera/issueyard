// Signing out a device (04 "Devices"): the home first, then every owner.
import type { AccountMembership } from "./account.js";
import { errorCode, type IndexApi } from "./index-api.js";

/**
 * Calls `revokeDevice` on the home, which dispatches `REVOKE_DEVICE`, then on
 * each owner of the registry. A home that can't be reached stops the
 * sign-out, since the account document is the list the user sees. An owner
 * that doesn't answer is returned: the next start of any Connect of the
 * account replays the sign-out there (`registerThisDevice`).
 */
export async function signOutDevice(input: {
  switchboardKey: string;
  homeUrl: string;
  memberships: readonly AccountMembership[];
  apiFor(url: string): IndexApi;
}): Promise<{ unreached: string[] }> {
  const home = new URL(input.homeUrl).origin;
  await input
    .apiFor(home)
    .revokeDevice({ switchboardKey: input.switchboardKey });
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
