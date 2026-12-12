import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { useEffect } from "react";
import { useAccount } from "../lib/account.js";
import { localSwitchboardOrigin } from "../lib/first-run.js";
import { graphqlIndexApi } from "../lib/index-api.js";
import type { StartContext, StartTask } from "../lib/start/context.js";
import { registerThisDevice } from "../lib/start/devices.js";
import { followHome } from "../lib/start/home.js";
import { syncMemberNames } from "../lib/member-names.js";
import { checkMembershipStatus } from "../lib/start/membership-status.js";
import { syncMemberships } from "../lib/start/memberships.js";
import { useIndexApi } from "../lib/use-index-api.js";

/** Chains that run side by side; the tasks of one chain run in order. */
const TASKS: readonly (readonly StartTask[])[] = [
  [followHome],
  [registerThisDevice],
  [syncMemberships, syncMemberNames],
  [checkMembershipStatus],
];

async function runChain(chain: readonly StartTask[], context: StartContext) {
  for (const task of chain) await task(context).catch(() => undefined);
}

/**
 * Runs the start-up tasks of sharing once per start, when the account
 * registry has loaded (04 "Devices", 18 "Endpoint routing"). A failing task
 * is retried at the next start.
 */
export function StartTasks() {
  const api = useIndexApi();
  const account = useAccount();
  const ready = account.status === "ready" ? account : undefined;
  const localOrigin = localSwitchboardOrigin(useDefaultDrivesUrl());
  useEffect(() => {
    if (!api || !ready) return;
    const apiFor = (url: string) =>
      graphqlIndexApi({
        origin: new URL(url).origin,
        token: ambientRenownTokenProvider,
      });
    const context: StartContext = {
      api,
      memberships: ready.memberships,
      devices: ready.devices,
      homeUrl: ready.homeUrl,
      local: localOrigin ? apiFor(localOrigin) : undefined,
      localOrigin,
      apiFor,
    };
    for (const chain of TASKS) void runChain(chain, context);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once per start: the registry may change while the app runs.
  }, [api, ready?.id]);
  return null;
}
