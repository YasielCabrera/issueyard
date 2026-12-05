import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import { useEffect } from "react";
import { useAccount } from "../lib/account.js";
import { graphqlIndexApi } from "../lib/index-api.js";
import type { StartContext, StartTask } from "../lib/start/context.js";
import { registerThisDevice } from "../lib/start/devices.js";
import { checkMembershipStatus } from "../lib/start/membership-status.js";
import { syncMemberships } from "../lib/start/memberships.js";
import { useIndexApi } from "../lib/use-index-api.js";

const TASKS: readonly StartTask[] = [
  registerThisDevice,
  syncMemberships,
  checkMembershipStatus,
];

/**
 * Runs the start-up tasks of sharing once per start, when the account
 * registry has loaded (04 "Devices", 18 "Endpoint routing"). A failing task
 * is retried at the next start.
 */
export function StartTasks() {
  const api = useIndexApi();
  const account = useAccount();
  const ready = account.status === "ready" ? account : undefined;
  useEffect(() => {
    if (!api || !ready) return;
    const context: StartContext = {
      api,
      memberships: ready.memberships,
      apiFor: (url) =>
        graphqlIndexApi({
          origin: new URL(url).origin,
          token: ambientRenownTokenProvider,
        }),
    };
    for (const task of TASKS) void task(context).catch(() => undefined);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once per start: the registry may change while the app runs.
  }, [api, ready?.id]);
  return null;
}
