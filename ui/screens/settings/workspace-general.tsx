import { useNavigate } from "@tanstack/react-router";
import { useDispatch } from "../../lib/reactor.js";
import { Workspace } from "document-models/workspace";
import { isImageIcon } from "../../../document-models/shared/rules.js";
import { ColorInput, CommitInput } from "../../components/commit-input.js";
import { CopyButton } from "../../components/copy-button.js";
import { LogoPicker, LogoPreview } from "../../components/logo-picker.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { Switch } from "../../components/ui/switch.js";
import { at, dispatchAsync, type Dispatch } from "../../lib/dispatch.js";
import { driveAddress } from "../../lib/organization-owner.js";
import type { IndexApi } from "../../lib/index-api.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { localSwitchboardOrigin } from "../../lib/loopback.js";
import { driveText } from "../../strings/drive.js";
import {
  atLeast,
  type ProjectDocument,
  type Role,
  type WorkspaceAction,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { useDriveSession } from "../../lib/drive-context.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { MoveWorkspaceSection } from "./move-workspace-section.js";
import { useOwnerIndexApi, type OwnerIndexApi } from "./owner-index-api.js";
import { DeleteWorkspaceGroup } from "./workspace-exit.js";
import { WorkspaceUpgradesGroup } from "./workspace-upgrades.js";
import { t } from "../../strings/index.js";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useSaveState,
} from "./layout.js";

const NONE = "none";

export function WorkspaceGeneralRoute() {
  const { workspace, projects, role, driveId } = useWorkspace();
  const [, dispatch] = useDispatch(workspace);
  const navigate = useNavigate();
  return (
    <WorkspaceGeneral
      workspace={workspace}
      driveId={driveId}
      projects={projects}
      role={role}
      dispatch={dispatch}
      api={useIndexApi()}
      owner={useOwnerIndexApi(workspace)}
      onGone={() => void navigate({ to: "/" })}
    />
  );
}

/**
 * Workspace → General (12 §5.9): name, slug, icon or logo and color, the
 * defaults members start with, and moving or deleting the workspace. Leaving
 * it is on Your profile.
 */
export function WorkspaceGeneral(props: {
  workspace: WorkspaceDocument;
  driveId?: string;
  projects: ProjectDocument[];
  role: Role | null;
  dispatch: Dispatch<WorkspaceAction>;
  api?: IndexApi;
  /** The workspace's owner, which holds its upgrades. */
  owner?: OwnerIndexApi;
  onGone?: () => void;
}) {
  const installed = useDriveSession();
  // A local desktop Switchboard is private to its device. Only share the
  // hosted origin, never the URL of the desktop's replica.
  const origin =
    installed?.owner.origin ??
    (localSwitchboardOrigin(props.owner?.origin)
      ? undefined
      : props.owner?.origin);
  const { save, state } = useSaveState();
  const ws = props.workspace.state.global;
  const canEdit = atLeast(props.role, "admin");
  const run = (action: WorkspaceAction) =>
    save(() => dispatchAsync(props.dispatch, action));
  const logo = !!ws.icon && isImageIcon(ws.icon);
  const appearance = (icon: string | null) =>
    void run(Workspace.actions.setWorkspaceAppearance({ icon, at: at() }));
  return (
    <SettingsPage
      title={t("settings.general")}
      description={t("settings.workspace.general.description")}
      scope="workspace"
      save={state}
    >
      <SettingsGroup
        title={t("settings.workspace.details")}
        description={canEdit ? undefined : t("settings.adminsOnly")}
      >
        <SettingsRow label={t("settings.workspace.name")} htmlFor="ws-name">
          <CommitInput
            id="ws-name"
            value={ws.name}
            maxLength={80}
            disabled={!canEdit}
            onCommit={(name) =>
              void run(Workspace.actions.setWorkspaceName({ name, at: at() }))
            }
          />
        </SettingsRow>
        <SettingsRow
          label={t("settings.workspace.slug")}
          description={t("settings.workspace.slug.description")}
          htmlFor="ws-slug"
        >
          <p
            id="ws-slug"
            className="text-sm wrap-anywhere text-muted-foreground"
          >
            {ws.slug}
          </p>
        </SettingsRow>
        <SettingsRow
          label={t("settings.workspace.appearance")}
          description={t("settings.workspace.appearance.description")}
          htmlFor="ws-icon"
        >
          <div className="flex items-center gap-2">
            {logo ? (
              <LogoPreview icon={ws.icon!} color={ws.color} />
            ) : (
              <CommitInput
                id="ws-icon"
                value={ws.icon ?? ""}
                maxLength={2}
                allowEmpty
                disabled={!canEdit}
                placeholder={ws.name.slice(0, 1).toUpperCase()}
                onCommit={(icon) => appearance(icon || null)}
              />
            )}
            <LogoPicker
              hasLogo={logo}
              disabled={!canEdit}
              onChange={appearance}
            />
            <ColorInput
              label={t("settings.workspace.color")}
              value={ws.color ?? "#6b7280"}
              disabled={!canEdit}
              onCommit={(color) =>
                void run(
                  Workspace.actions.setWorkspaceAppearance({
                    color,
                    at: at(),
                  }),
                )
              }
            />
          </div>
        </SettingsRow>
      </SettingsGroup>
      {origin && props.driveId && (
        <SettingsGroup
          title={driveText("drive.setup.sync")}
          description={driveText("drive.setup.useAddress")}
        >
          <SettingsRow
            label={driveText("drive.setup.driveAddress")}
            description={driveAddress(origin, props.driveId)}
          >
            <CopyButton
              size="sm"
              value={driveAddress(origin, props.driveId)}
              label={driveText("drive.setup.copy")}
            />
          </SettingsRow>
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">
              {driveText("drive.setup.details")}
            </summary>
            <dl className="mt-2 grid gap-1">
              <dt>{driveText("drive.setup.driveId")}</dt>
              <dd className="font-mono break-all">{props.driveId}</dd>
              <dt className="mt-1">{driveText("drive.setup.key")}</dt>
              <dd className="font-mono break-all">{ws.switchboard.appKey}</dd>
            </dl>
          </details>
        </SettingsGroup>
      )}
      <SettingsGroup
        title={t("settings.workspace.memberDefaults")}
        description={
          canEdit
            ? t("settings.workspace.memberDefaults.description")
            : t("settings.adminsOnly")
        }
      >
        <SettingsRow
          label={t("settings.workspace.defaultProject")}
          description={t("settings.workspace.defaultProject.description")}
        >
          <Select
            disabled={!canEdit}
            value={ws.settings.defaultProjectId ?? NONE}
            onValueChange={(value) =>
              void run(
                Workspace.actions.setWorkspaceSettings({
                  defaultProjectId: value === NONE ? null : value,
                  autoWatch: ws.settings.autoWatch,
                  at: at(),
                }),
              )
            }
          >
            <SelectTrigger
              size="sm"
              className="w-full"
              aria-label={t("settings.workspace.defaultProject")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>
                {t("settings.workspace.defaultProject.none")}
              </SelectItem>
              {props.projects.map((p) => (
                <SelectItem key={p.header.id} value={p.header.id}>
                  {p.state.global.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
        {canEdit && (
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
                void run(
                  Workspace.actions.setWorkspaceSettings({
                    defaultProjectId: ws.settings.defaultProjectId,
                    autoWatch,
                    at: at(),
                  }),
                )
              }
            />
          </SettingsRow>
        )}
      </SettingsGroup>
      {!installed && props.owner && (
        <WorkspaceUpgradesGroup
          workspace={props.workspace}
          role={props.role}
          owner={props.owner}
        />
      )}
      {!installed && (
        <>
          <MoveWorkspaceSection workspace={props.workspace} role={props.role} />
          <DeleteWorkspaceGroup
            api={props.api}
            workspaceId={props.workspace.header.id}
            name={ws.name}
            slug={ws.slug}
            role={props.role}
            onGone={props.onGone}
          />
        </>
      )}
    </SettingsPage>
  );
}
