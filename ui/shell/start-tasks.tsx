import {
  getPHStore,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { ownerToken } from "../lib/owner-authorization.js";
import { savedOrganization } from "../lib/organization-owner.js";
import { useEffect } from "react";
import {
  chosenHome,
  isHomeUrl,
  sameHome,
  seenFromHere,
} from "../lib/home-store.js";
import { reloadAccount, useAccount } from "../lib/account.js";
import { localSwitchboardOrigin } from "../lib/first-run.js";
import { graphqlIndexApi } from "../lib/index-api.js";
import type { StartContext, StartTask } from "../lib/start/context.js";
import { registerThisDevice } from "../lib/start/devices.js";
import { followHome } from "../lib/start/home.js";
import { syncMemberNames } from "../lib/member-names.js";
import { checkMembershipStatus } from "../lib/start/membership-status.js";
import { syncMemberships } from "../lib/start/memberships.js";
import { useIndexApi, useServiceOrigin } from "../lib/use-index-api.js";

/** Chains that run side by side; the tasks of one chain run in order. */
const TASKS: readonly (readonly StartTask[])[] = [
  [registerThisDevice],
  [syncMemberships, syncMemberNames],
  [checkMembershipStatus],
];

async function runChain(chain: readonly StartTask[], context: StartContext) {
  for (const task of chain) {
    if (context.current && !context.current()) return;
    await task(context).catch(() => undefined);
  }
}

/**
 * Runs the start-up tasks of sharing once per start, when the account
 * registry has loaded (04 "Devices", 18 "Endpoint routing"). A failing task
 * is retried at the next start.
 */
export function StartTasks() {
  const api = useIndexApi("account");
  const home = useServiceOrigin("account");
  const account = useAccount();
  const ready = account.status === "ready" ? account : undefined;
  const localOrigin = localSwitchboardOrigin(useDefaultDrivesUrl());
  useEffect(() => {
    if (!api || !ready) return;
    let current = true;
    const pointed = home ?? chosenHome() ?? localOrigin;
    if (!pointed || !isHomeUrl(pointed)) return;
    const me = getPHStore()?.renown?.user?.address.toLowerCase();
    const pinned = new Set<string>();
    if (me)
      for (const membership of ready.memberships) {
        try {
          const held = savedOrganization(me, membership.driveId);
          if (held && held.workspaceId === membership.workspaceId)
            pinned.add(held.origin);
        } catch {
          /* A damaged record cannot redirect other start tasks. */
        }
      }
    const apiFor = (stored: string) => {
      const url = seenFromHere(stored);
      if (!isHomeUrl(url) || !current)
        throw new Error("Unavailable Switchboard");
      const origin =
        localOrigin &&
        !chosenHome() &&
        !pinned.has(new URL(url).origin) &&
        sameHome(localOrigin, url)
          ? localOrigin
          : new URL(url).origin;
      return graphqlIndexApi({
        origin,
        token: ownerToken(origin, { current: () => current }),
      });
    };
    const context = {
      api: apiFor(pointed),
      current: () => current,
      inactiveWorkspaceIds: ready.inactiveWorkspaceIds,
      memberships: ready.memberships,
      devices: ready.devices,
      homeUrl: ready.homeUrl,
      local: localOrigin ? apiFor(localOrigin) : undefined,
      localOrigin,
      apiFor,
    } satisfies StartContext;
    void (async () => {
      const old = chosenHome();
      await followHome(context);
      if (!context.current()) return;
      if (old !== chosenHome()) {
        const fresh = await apiFor(chosenHome()!).account();
        if (context.current() && fresh) reloadAccount(fresh.address);
        return;
      }
      if (ready.homeUrl && !sameHome(ready.homeUrl, pointed)) return;
      for (const chain of TASKS) void runChain(chain, context);
    })().catch(() => undefined);
    return () => {
      current = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once per start: the registry may change while the app runs.
  }, [api, home, ready?.id]);
  return null;
}
