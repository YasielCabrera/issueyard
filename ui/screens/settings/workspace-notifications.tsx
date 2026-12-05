import { useDispatch } from "@powerhousedao/reactor-browser";
import { Workspace } from "document-models/workspace";
import { useEffect, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { Switch } from "../../components/ui/switch.js";
import { at, dispatchAsync, type Dispatch } from "../../lib/dispatch.js";
import {
  atLeast,
  type Role,
  type WorkspaceAction,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { useInboxApi, type InboxApi } from "../inbox/api.js";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useSaveState,
} from "./layout.js";

type Choice = "default" | "always" | "never";
const toChoice = (value: boolean | null | undefined): Choice =>
  value === true ? "always" : value === false ? "never" : "default";
const fromChoice = (choice: Choice) =>
  choice === "always" ? true : choice === "never" ? false : null;

export function WorkspaceNotificationsRoute() {
  const { workspace, role, me } = useWorkspace();
  const [, dispatch] = useDispatch(workspace);
  const api = useInboxApi();
  return (
    <WorkspaceNotifications
      workspace={workspace}
      role={role}
      me={me}
      dispatch={dispatch}
      api={api}
    />
  );
}

/**
 * Whether the workspace's owner answers: one `inboxCount` call, repeated when
 * the browser comes back online. An owner that is down, or no Switchboard at
 * all, reads as unreachable.
 */
export function useOwnerReachable(
  api: InboxApi | undefined,
  workspaceId: string,
): boolean {
  const [reachable, setReachable] = useState(true);
  useEffect(() => {
    if (!api) return;
    let current = true;
    const probe = () =>
      api.count(workspaceId).then(
        () => current && setReachable(true),
        () => current && setReachable(false),
      );
    const down = () => setReachable(false);
    void probe();
    window.addEventListener("online", probe);
    window.addEventListener("offline", down);
    return () => {
      current = false;
      window.removeEventListener("online", probe);
      window.removeEventListener("offline", down);
    };
  }, [api, workspaceId]);
  return !!api && reachable;
}

/**
 * Workspace → Notifications (11 "Watchers and auto-watch", 12 §5.9): the
 * member's Auto-watch, which needs the workspace's owner, and for admins the
 * workspace default.
 */
export function WorkspaceNotifications(props: {
  workspace: WorkspaceDocument;
  role: Role | null;
  me: string | undefined;
  dispatch: Dispatch<WorkspaceAction>;
  api: InboxApi | undefined;
}) {
  const { save, state } = useSaveState();
  const reachable = useOwnerReachable(props.api, props.workspace.header.id);
  const ws = props.workspace.state.global;
  const own = ws.members.find((m) => m.address.toLowerCase() === props.me);
  const canDefault = atLeast(props.role, "admin");
  return (
    <SettingsPage
      title={t("settings.notifications")}
      description={t("settings.notifications.description")}
      save={state}
    >
      <SettingsGroup title={t("settings.notifications.autoWatch")}>
        <SettingsRow
          label={t("settings.notifications.autoWatch")}
          description={
            reachable
              ? t("settings.notifications.autoWatch.description")
              : t("settings.notifications.autoWatch.offline")
          }
        >
          <Select
            disabled={!reachable || !own}
            value={toChoice(own?.autoWatch)}
            onValueChange={(value) =>
              void save(() =>
                props.api!.setAutoWatch(
                  props.workspace.header.id,
                  fromChoice(value as Choice),
                ),
              )
            }
          >
            <SelectTrigger aria-label={t("settings.notifications.autoWatch")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">
                {t("settings.notifications.autoWatch.default")}
              </SelectItem>
              <SelectItem value="always">
                {t("settings.notifications.autoWatch.always")}
              </SelectItem>
              <SelectItem value="never">
                {t("settings.notifications.autoWatch.never")}
              </SelectItem>
            </SelectContent>
          </Select>
        </SettingsRow>
        {canDefault && (
          <SettingsRow
            label={t("settings.notifications.workspaceDefault")}
            description={t(
              "settings.notifications.workspaceDefault.description",
            )}
          >
            <Switch
              aria-label={t("settings.notifications.workspaceDefault")}
              checked={ws.settings.autoWatch}
              onCheckedChange={(autoWatch) =>
                void save(() =>
                  dispatchAsync(
                    props.dispatch,
                    Workspace.actions.setWorkspaceSettings({
                      defaultProjectId: ws.settings.defaultProjectId,
                      autoWatch,
                      at: at(),
                    }),
                  ),
                )
              }
            />
          </SettingsRow>
        )}
      </SettingsGroup>
    </SettingsPage>
  );
}
