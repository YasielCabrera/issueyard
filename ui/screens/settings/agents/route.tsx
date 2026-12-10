import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
  useRenownUrl,
} from "@powerhousedao/reactor-browser";
import { useMemo } from "react";
import { useWorkspace } from "../../../lib/workspace-context.js";
import { switchboardOrigin } from "../../../lib/use-index-api.js";
import { httpAgentsApi } from "./api.js";
import { MyAgentsSettings } from "./my-agents.js";
import { AgentsSettings } from "./screen.js";

/**
 * The agents API of the open workspace's owner: the hosted owner's URL when
 * the workspace names one, else the Switchboard this Connect talks to.
 */
function useAgentsApi() {
  const { workspace } = useWorkspace();
  const local = switchboardOrigin(useDefaultDrivesUrl());
  const renownUrl = useRenownUrl();
  const owner = workspace.state.global.switchboard.url;
  const origin =
    owner && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(owner)
      ? new URL(owner).origin
      : local;
  const api = useMemo(
    () =>
      origin
        ? httpAgentsApi({
            origin,
            renownUrl,
            token: ambientRenownTokenProvider,
          })
        : undefined,
    [origin, renownUrl],
  );
  return { origin, api };
}

export function AgentsRoute() {
  const { workspace, me, role } = useWorkspace();
  const { api } = useAgentsApi();
  return <AgentsSettings workspace={workspace} me={me} role={role} api={api} />;
}

export function MyAgentsRoute() {
  const { origin, api } = useAgentsApi();
  return <MyAgentsSettings serverUrl={origin} api={api} />;
}
