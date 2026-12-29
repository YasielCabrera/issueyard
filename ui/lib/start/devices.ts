// Owner: lane L4. Registers this device with its client version on the home and every owner, and replays revocations that haven't reached an owner (04 "Devices").
import { CLIENT_VERSION } from "../client-gate.js";
import { thisDeviceId } from "../home-store.js";
import { t } from "../../strings/index.js";
import type { StartContext, StartTask } from "./context.js";

/** Every Switchboard the account's registry names: its home and each owner, once by origin. */
export function registryOrigins(context: StartContext): string[] {
  const urls = [
    context.homeUrl,
    ...context.memberships.map((m) => m.ownerUrl),
  ].filter((url): url is string => Boolean(url));
  return [...new Set(urls.map((url) => new URL(url).origin))];
}

/**
 * At every start (04 "Devices", step 5): a desktop registers its own
 * Switchboard key on the home and on each owner, and every start replays
 * the sign-out of each device the account document marks revoked, because
 * an owner that was unreachable when the user signed it out learns it here.
 * A browser-only Connect is no device and registers nothing, but replays.
 * Both calls are idempotent, and a Switchboard that doesn't answer is tried
 * again at the next start.
 */
export const registerThisDevice: StartTask = async (context) => {
  const origins = registryOrigins(context);
  const reach = (origin: string) =>
    origin === context.localOrigin && context.local
      ? context.local
      : context.apiFor(origin);

  for (const device of context.devices) {
    if (context.current && !context.current()) return;
    if (!device.revokedAt) continue;
    for (const origin of origins)
      await reach(origin)
        .revokeDevice({ switchboardKey: device.switchboardKey })
        .catch(() => undefined);
  }

  if (!context.local) return;
  const { appKey } = await context.local.serverInfo();
  const mine = context.devices.find((d) => d.switchboardKey === appKey);
  if (mine?.revokedAt) return;
  const input = {
    id: mine?.id ?? thisDeviceId(),
    label: mine?.label ?? t("devices.thisComputer"),
    switchboardKey: appKey,
    clientVersion: CLIENT_VERSION,
  };
  for (const origin of origins) {
    if (context.current && !context.current()) return;
    await reach(origin)
      .registerDevice(input)
      .catch(() => undefined);
  }
};
