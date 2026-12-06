// Owner: lane L7b. Settings → Workspace → General: the entry to move the workspace to a cloud home (04 "Moving a workspace"; offered only to an owner, on the desktop that owns it).
import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { Workspace } from "document-models/workspace";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../../components/ui/button.js";
import { useAccount } from "../../lib/account.js";
import { at, dispatchAsync } from "../../lib/dispatch.js";
import { localSwitchboardOrigin } from "../../lib/first-run.js";
import { graphqlIndexApi, type IndexApi } from "../../lib/index-api.js";
import { useDispatch } from "../../lib/reactor.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import type { Role, WorkspaceDocument } from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { MoveWorkspaceDialog } from "./move-workspace-dialog.js";
import {
  carryDrives,
  uncarryDrives,
  moveOffered,
  ownerKeyOf,
  type MoveDeps,
} from "./move-workspace-steps.js";
import { SettingsGroup, SettingsRow } from "./layout.js";

export function MoveWorkspaceSection(props: {
  workspace: WorkspaceDocument;
  role: Role | null;
}) {
  const account = useAccount();
  const local = useIndexApi();
  const { driveId } = useWorkspace();
  const [, dispatch] = useDispatch(props.workspace);
  const localOrigin = localSwitchboardOrigin(useDefaultDrivesUrl());
  const [localKey, setLocalKey] = useState<string>();
  useEffect(() => {
    if (!local || !localOrigin) return;
    let live = true;
    void local
      .serverInfo()
      .then((info) => live && setLocalKey(info.appKey))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [local, localOrigin]);
  const homeUrl = account.status === "ready" ? account.homeUrl : null;
  const apiFor = useCallback(
    (url: string) =>
      graphqlIndexApi({
        origin: new URL(url).origin,
        token: ambientRenownTokenProvider,
      }),
    [],
  );
  const driveIds = useMemo(
    () => [
      ...new Set([
        driveId,
        ...(props.workspace.state.global.projects ?? []).map(
          (entry) => entry.driveId,
        ),
      ]),
    ],
    [props.workspace, driveId],
  );
  return (
    <MoveWorkspaceEntry
      workspace={props.workspace}
      role={props.role}
      homeUrl={homeUrl}
      localOrigin={localOrigin}
      localKey={localKey}
      local={local}
      apiFor={apiFor}
      driveIds={driveIds}
      sign={(identity) =>
        dispatchAsync(
          dispatch,
          Workspace.actions.setSwitchboard({
            switchboard: identity,
            at: at(),
          }),
        )
      }
    />
  );
}

/** The entry and its dialog, given what the hooks of `MoveWorkspaceSection` found. */
export function MoveWorkspaceEntry(props: {
  workspace: WorkspaceDocument;
  role: Role | null;
  homeUrl: string | null;
  localOrigin: string | undefined;
  localKey: string | undefined;
  local: IndexApi | undefined;
  apiFor: (url: string) => IndexApi;
  driveIds: readonly string[];
  sign: MoveDeps["sign"];
  carry?: MoveDeps["carry"];
  uncarry?: MoveDeps["uncarry"];
}) {
  const [open, setOpen] = useState(false);
  const { homeUrl, localOrigin, local } = props;
  const offered = moveOffered({
    role: props.role,
    ownerKey: ownerKeyOf(props.workspace),
    localKey: props.localKey,
    homeUrl,
    localOrigin,
  });
  if (!offered || !homeUrl || !localOrigin || !local) return null;
  const ws = props.workspace.state.global;
  const home = new URL(homeUrl).host;
  const deps: MoveDeps = {
    workspaceId: props.workspace.header.id,
    driveIds: props.driveIds,
    local,
    localUrl: localOrigin,
    cloud: props.apiFor(homeUrl),
    cloudUrl: new URL(homeUrl).origin,
    carry: props.carry ?? carryDrives,
    uncarry: props.uncarry ?? uncarryDrives,
    sign: props.sign,
  };
  return (
    <SettingsGroup title={t("move.title")}>
      <SettingsRow
        label={t("move.title")}
        description={t("move.description", { name: ws.name, home })}
      >
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          {t("move.open")}
        </Button>
      </SettingsRow>
      <MoveWorkspaceDialog
        open={open}
        onOpenChange={setOpen}
        name={ws.name}
        slug={ws.slug}
        home={home}
        deps={deps}
      />
    </SettingsGroup>
  );
}
