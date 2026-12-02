import { CommitInput } from "../../components/commit-input.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { useAccountPreferences, type Preferences } from "../../lib/account.js";
import type { IndexApi } from "../../lib/index-api.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useSaveState,
} from "./layout.js";

export function AccountPreferencesRoute() {
  const { workspace, me } = useWorkspace();
  const { preferences, set, ready } = useAccountPreferences();
  const handle =
    workspace.state.global.members.find((m) => m.address.toLowerCase() === me)
      ?.handle ?? "";
  return (
    <AccountPreferences
      workspaceId={workspace.header.id}
      workspaceName={workspace.state.global.name}
      handle={handle}
      preferences={preferences}
      preferencesReady={ready}
      setPreference={set}
      api={useIndexApi()}
    />
  );
}

/**
 * Account → Profile and preferences (12 §5.9): the handle for this
 * workspace (setHandle on the owner) and the account-wide preferences, which
 * live in the account document.
 */
export function AccountPreferences(props: {
  workspaceId: string;
  workspaceName: string;
  handle: string;
  preferences: Preferences;
  preferencesReady: boolean;
  setPreference: (key: string, value: unknown) => Promise<void>;
  api: IndexApi | undefined;
}) {
  const { state, save } = useSaveState();
  const api = props.api;
  return (
    <SettingsPage
      title={t("settings.preferences")}
      description={t("settings.account.preferences.description")}
      save={state}
    >
      <SettingsGroup
        title={t("settings.account.profile")}
        description={t("settings.account.profile.description", {
          workspace: props.workspaceName,
        })}
      >
        <SettingsRow
          label={t("settings.account.handle")}
          description={t("settings.account.handle.description")}
          htmlFor="handle"
        >
          <CommitInput
            id="handle"
            value={props.handle}
            disabled={!api}
            maxLength={39}
            onCommit={(handle) =>
              void save(() =>
                api!.setHandle({ workspaceId: props.workspaceId, handle }),
              )
            }
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t("settings.account.tickets")}>
        <SettingsRow
          label={t("settings.account.openMode")}
          description={t("settings.account.openMode.description")}
        >
          <Select
            disabled={!props.preferencesReady}
            value={props.preferences["ticket.openMode"] ?? "panel"}
            onValueChange={(value) =>
              void save(() => props.setPreference("ticket.openMode", value))
            }
          >
            <SelectTrigger
              size="sm"
              className="w-full"
              aria-label={t("settings.account.openMode")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="panel">
                {t("settings.account.openMode.panel")}
              </SelectItem>
              <SelectItem value="page">
                {t("settings.account.openMode.page")}
              </SelectItem>
            </SelectContent>
          </Select>
        </SettingsRow>
        <SettingsRow
          label={t("settings.account.activityOrder")}
          description={t("settings.account.activityOrder.description")}
        >
          <Select
            disabled={!props.preferencesReady}
            value={props.preferences["ticket.activityOrder"] ?? "oldest"}
            onValueChange={(value) =>
              void save(() =>
                props.setPreference("ticket.activityOrder", value),
              )
            }
          >
            <SelectTrigger
              size="sm"
              className="w-full"
              aria-label={t("settings.account.activityOrder")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="oldest">
                {t("settings.account.activityOrder.oldest")}
              </SelectItem>
              <SelectItem value="newest">
                {t("settings.account.activityOrder.newest")}
              </SelectItem>
            </SelectContent>
          </Select>
        </SettingsRow>
      </SettingsGroup>
    </SettingsPage>
  );
}
