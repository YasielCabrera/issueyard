import { useDriveSession } from "./drive-context.js";
import { ownerToken } from "./owner-authorization.js";
import {
  getPHStore,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useHostedHome } from "./hosted-home.js";
import { browserProfile } from "./browser-profile.js";
import { localSwitchboardOrigin } from "./first-run.js";
import { chosenHome, isHomeUrl } from "./home-store.js";
import { graphqlIndexApi, type IndexApi } from "./index-api.js";
import { savedOrganization, workspaceOwner } from "./organization-owner.js";
import { useOptionalWorkspace } from "./workspace-context.js";

const IndexApiContext = createContext<IndexApi | null>(null);

export function IndexApiProvider(props: {
  api: IndexApi;
  children: ReactNode;
}) {
  return (
    <IndexApiContext.Provider value={props.api}>
      {props.children}
    </IndexApiContext.Provider>
  );
}

type Service = "index" | "account" | "owner" | "create";
type Source = {
  local?: string;
  home?: string;
  owner?: string;
  selected: boolean;
  explicitHome?: string;
};

/** A desktop keeps its local read model and creates solo drives locally.
 * Web clients read from the verified owner of the selected workspace.
 * An unrelated Connect default drive can never select a service. */
export function serviceOrigin(service: Service, source: Source) {
  const { local, home, owner, selected, explicitHome } = source;
  if (service === "account") return explicitHome ?? local ?? home;
  if (service === "create") return local ?? home;
  if (service === "index" && local) return local;
  return selected ? owner : (local ?? home);
}

export const switchboardOrigin = localSwitchboardOrigin;

export function useServiceOrigin(service: Service = "index") {
  const local = localSwitchboardOrigin(useDefaultDrivesUrl());
  const drive = useDriveSession();
  const hosted = useHostedHome(!drive && !local && !!getPHStore());
  const workspace = useOptionalWorkspace();
  if (drive)
    return drive.api && (service === "index" || service === "owner")
      ? drive.owner.origin
      : undefined;
  const pointer = chosenHome();
  let owner: string | undefined;
  if (workspace) {
    const ref = workspace.workspace.state.global.switchboard;
    try {
      const pin = workspace.me
        ? savedOrganization(workspace.me, workspace.driveId)
        : undefined;
      const named = workspaceOwner(ref, local ? undefined : pin);
      const url = named && isHomeUrl(named) ? named : undefined;
      if (pin) {
        if (
          pin.workspaceId === workspace.workspace.header.id &&
          pin.appKey === ref.appKey &&
          pin.origin === url
        )
          owner = pin.origin;
      } else if (local) {
        // Historical desktop workspaces may carry the previous loopback port.
        owner = !url || localSwitchboardOrigin(url) ? local : url;
      } else if (
        url &&
        url === hosted.origin &&
        (!hosted.configured?.appKey || hosted.configured.appKey === ref.appKey)
      )
        owner = url;
    } catch {
      /* a damaged binding cannot select a service */
    }
  }
  return serviceOrigin(service, {
    local,
    home: hosted.origin,
    owner,
    selected: !!workspace,
    explicitHome:
      pointer && isHomeUrl(pointer) ? new URL(pointer).origin : undefined,
  });
}

export function useIndexApi(service: Service = "index"): IndexApi | undefined {
  const provided = useContext(IndexApiContext);
  const origin = useServiceOrigin(service);
  const drive = useDriveSession();
  return useMemo(
    () =>
      drive
        ? service === "index" || service === "owner"
          ? drive.api
          : undefined
        : (provided ??
          (origin
            ? graphqlIndexApi({
                origin,
                token: ownerToken(origin),
                refreshOnSubscribe: browserProfile(),
              })
            : undefined)),
    [provided, origin, drive, service],
  );
}
