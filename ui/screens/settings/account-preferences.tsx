import { useDriveSession } from "../../lib/drive-context.js";
import { driveText } from "../../strings/drive.js";
import { CommitInput } from "../../components/commit-input.js";
import { CopyIcon, useCopy } from "../../components/copy-button.js";
import { Button } from "../../components/ui/button.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { DISPLAY_NAME_MAX } from "../../../document-models/shared/display-name.js";
import {
  showSavedNameUntilSynced,
  useAccount,
  useAccountPreferences,
  type Preferences,
} from "../../lib/account.js";
import { ownerApi, saveAccountName } from "../../lib/member-names.js";
import { shortAddress } from "../../../document-models/shared/handles.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { AppLink, paths } from "../../lib/links.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useSaveState,
} from "./layout.js";

export function AccountPreferencesRoute() {
  const { workspace, me, slug } = useWorkspace();
  const { preferences, set, ready } = useAccountPreferences();
  const account = useAccount();
  const api = useIndexApi();
  const profile = workspace.state.global.members.find(
    (m) => m.address.toLowerCase() === me,
  );
  const named = account.status === "ready" ? account : undefined;
  const home = named?.homeUrl ? ownerApi(named.homeUrl) : api;
  return (
    <AccountPreferences
      address={me ?? ""}
      displayName={named?.displayName ?? profile?.displayName ?? ""}
      preferences={preferences}
      preferencesReady={ready}
      setPreference={set}
      appearanceHref={paths.workspaceSettings(slug, "appearance")}
      rename={
        named && home && me
          ? async (displayName) => {
              const saved = await saveAccountName({
                home,
                displayName,
                memberships: named.memberships.filter((m) => !m.leftAt),
              });
              showSavedNameUntilSynced(me, saved);
            }
          : undefined
      }
    />
  );
}

/**
 * Account → Preferences (12 §5.9): the account's name, saved on the home and
 * copied to every workspace's profile; the account-wide preferences, which
 * live in the account document; and the wallet address under Advanced. The
 * handle is per workspace, on Your profile.
 */
export function AccountPreferences(props: {
  address: string;
  displayName: string;
  preferences: Preferences;
  preferencesReady: boolean;
  setPreference: (key: string, value: unknown) => Promise<void>;
  /** This computer's Appearance page, where the theme is. */
  appearanceHref?: string;
  /** Saves the account's name everywhere; undefined while the account loads. */
  rename: ((displayName: string) => Promise<void>) | undefined;
}) {
  const local = !!useDriveSession();
  const { state, save } = useSaveState();
  const wallet = useCopy(t("settings.account.wallet.copyFailed"));
  return (
    <SettingsPage
      title={t("settings.preferences")}
      description={
        local
          ? driveText("drive.preferences.local")
          : t("settings.account.preferences.description")
      }
      scope="account"
      save={state}
    >
      {!local && (
        <SettingsGroup title={t("settings.account.profile")}>
          <SettingsRow
            label={t("settings.account.name")}
            description={t("settings.account.name.description")}
            htmlFor="display-name"
          >
            <CommitInput
              id="display-name"
              value={props.displayName}
              disabled={!props.rename}
              maxLength={DISPLAY_NAME_MAX}
              autoComplete="name"
              onCommit={(name) => void save(() => props.rename!(name))}
            />
          </SettingsRow>
        </SettingsGroup>
      )}
      <SettingsGroup title={t("settings.account.issues")}>
        <SettingsRow
          label={t("settings.account.openMode")}
          description={t("settings.account.openMode.description")}
        >
          <Select
            disabled={!props.preferencesReady}
            value={props.preferences["issue.openMode"] ?? "panel"}
            onValueChange={(value) =>
              void save(() => props.setPreference("issue.openMode", value))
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
            value={props.preferences["issue.activityOrder"] ?? "oldest"}
            onValueChange={(value) =>
              void save(() => props.setPreference("issue.activityOrder", value))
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
      <SettingsGroup title={t("settings.account.advanced")}>
        <SettingsRow
          label={t("settings.account.wallet")}
          description={t("settings.account.wallet.description")}
        >
          <div className="flex items-center justify-end gap-2">
            <span className="font-mono text-xs text-muted-foreground">
              {props.address ? shortAddress(props.address) : ""}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="px-2.5"
              disabled={!props.address}
              onClick={() => wallet.copy(props.address)}
            >
              <CopyIcon copied={wallet.copied} />
              {t("settings.account.wallet.copy")}
            </Button>
          </div>
        </SettingsRow>
      </SettingsGroup>
      {props.appearanceHref && (
        <p className="text-xs text-muted-foreground">
          {t("settings.account.preferences.theme")}{" "}
          <AppLink
            href={props.appearanceHref}
            className="text-foreground underline-offset-4 hover:underline"
          >
            {t("settings.appearance")}
          </AppLink>
        </p>
      )}
    </SettingsPage>
  );
}
