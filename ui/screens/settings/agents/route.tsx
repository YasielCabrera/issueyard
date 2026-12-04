import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
  useRenownUrl,
} from "@powerhousedao/reactor-browser";
import { useMemo } from "react";
import { useWorkspace } from "../../../lib/workspace-context.js";
import { switchboardOrigin } from "../../../lib/use-index-api.js";
import { httpAgentsApi } from "./api.js";
import { AgentsSettings } from "./screen.js";

/**
 * Settings → Agents against the workspace's owner: the hosted owner's URL
 * when the workspace names one, else the Switchboard this Connect talks to.
 */
export function AgentsRoute() {
  const { workspace, projects, me, role } = useWorkspace();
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
  return (
    <AgentsSettings
      workspace={workspace}
      projects={projects}
      me={me}
      role={role}
      serverUrl={origin}
      api={api}
    />
  );
}
