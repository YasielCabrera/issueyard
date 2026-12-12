import { memberLabel } from "../../../document-models/shared/handles.js";
import { useDispatch } from "../../lib/reactor.js";
import { Project } from "document-models/project";
import { useState } from "react";
import { isImageIcon } from "../../../document-models/shared/rules.js";
import { ColorInput, CommitInput } from "../../components/commit-input.js";
import { LogoPicker, LogoPreview } from "../../components/logo-picker.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { Textarea } from "../../components/ui/textarea.js";
import { at, dispatchAsync, type Dispatch } from "../../lib/dispatch.js";
import type { IndexApi } from "../../lib/index-api.js";
import { paths, useGo } from "../../lib/links.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import {
  atLeast,
  type MemberProfile,
  type ProjectAction,
  type ProjectDocument,
  type Role,
} from "../../lib/workspace.js";
import { useProject, useWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { keyProblem } from "../project/project-key.js";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useSaveState,
} from "./layout.js";

const NO_LEAD = "none";

export function ProjectGeneralRoute() {
  const project = useProject();
  const { workspace, role, slug } = useWorkspace();
  const [, dispatch] = useDispatch(project);
  const go = useGo();
  return (
    <ProjectGeneral
      project={project}
      workspaceId={workspace.header.id}
      members={workspace.state.global.members}
      role={role}
      dispatch={dispatch}
      api={useIndexApi()}
      onKeyChanged={(key) =>
        go(paths.projectSettings(slug, key), {
          replace: true,
        })
      }
    />
  );
}

/**
 * Project → General (12 §5.9): name, key (editable until the first issue
 * is numbered), description, icon or logo and color, lead, access, and Archive
 * project in the last group.
 */
export function ProjectGeneral(props: {
  project: ProjectDocument;
  workspaceId: string;
  members: MemberProfile[];
  role: Role | null;
  dispatch: Dispatch<ProjectAction>;
  api: IndexApi | undefined;
  onKeyChanged: (key: string) => void;
}) {
  const { state, save } = useSaveState();
  const [archiving, setArchiving] = useState(false);
  const p = props.project.state.global;
  const canEdit = atLeast(props.role, "admin");
  const keyFixed = p.numberFloor > 0;
  const logo = !!p.icon && isImageIcon(p.icon);
  const details = (
    patch: Partial<Parameters<typeof Project.actions.setProjectDetails>[0]>,
  ) =>
    save(() =>
      dispatchAsync(
        props.dispatch,
        Project.actions.setProjectDetails({ ...patch, at: at() }),
      ),
    );
  return (
    <SettingsPage
      title={t("settings.general")}
      description={t("settings.project.general.description", { name: p.name })}
      save={state}
    >
      <SettingsGroup
        title={t("settings.project.details")}
        description={canEdit ? undefined : t("settings.adminsOnly")}
      >
        <SettingsRow label={t("settings.project.name")} htmlFor="project-name">
          <CommitInput
            id="project-name"
            value={p.name}
            maxLength={80}
            disabled={!canEdit}
            onCommit={(name) => void details({ name })}
          />
        </SettingsRow>
        <SettingsRow
          label={t("settings.project.key")}
          description={
            keyFixed
              ? t("settings.project.key.fixed")
              : t("settings.project.key.description")
          }
          htmlFor="project-key"
        >
          <CommitInput
            id="project-key"
            className="font-mono uppercase"
            value={p.key ?? ""}
            maxLength={10}
            disabled={!canEdit || keyFixed || !props.api}
            onCommit={(raw) => {
              const key = raw.toUpperCase();
              if (keyProblem(key) !== null) return;
              void save(async () => {
                const saved = await props.api!.setProjectKey({
                  workspaceId: props.workspaceId,
                  projectId: props.project.header.id,
                  key,
                });
                props.onKeyChanged(saved);
              });
            }}
          />
        </SettingsRow>
        <SettingsRow
          stacked
          label={t("settings.project.description")}
          htmlFor="project-description"
        >
          <Textarea
            id="project-description"
            defaultValue={p.description ?? ""}
            key={p.description ?? ""}
            maxLength={2000}
            rows={3}
            disabled={!canEdit}
            onBlur={(e) => {
              const description = e.target.value.trim() || null;
              if (description !== (p.description ?? null))
                void details({ description });
            }}
          />
        </SettingsRow>
        <SettingsRow
          label={t("settings.project.appearance")}
          htmlFor="project-icon"
        >
          <div className="flex items-center gap-2">
            {logo ? (
              <LogoPreview icon={p.icon!} color={p.color} />
            ) : (
              <CommitInput
                id="project-icon"
                value={p.icon ?? ""}
                maxLength={2}
                allowEmpty
                disabled={!canEdit}
                placeholder={(p.key ?? "").slice(0, 2)}
                onCommit={(icon) => void details({ icon: icon || null })}
              />
            )}
            <LogoPicker
              hasLogo={logo}
              disabled={!canEdit}
              onChange={(icon) => void details({ icon })}
            />
            <ColorInput
              label={t("settings.project.color")}
              value={p.color ?? "#6b7280"}
              disabled={!canEdit}
              onCommit={(color) => void details({ color })}
            />
          </div>
        </SettingsRow>
        <SettingsRow label={t("settings.project.lead")}>
          <Select
            disabled={!canEdit}
            value={p.leadAddress ?? NO_LEAD}
            onValueChange={(value) =>
              void details({ leadAddress: value === NO_LEAD ? null : value })
            }
          >
            <SelectTrigger
              size="sm"
              className="w-full"
              aria-label={t("settings.project.lead")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_LEAD}>{t("common.none")}</SelectItem>
              {props.members.map((m) => (
                <SelectItem key={m.address} value={m.address}>
                  {memberLabel(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t("settings.project.access")}>
        <p className="py-4 text-sm text-muted-foreground">
          {t("settings.project.access.open")}
        </p>
      </SettingsGroup>
      {canEdit && (
        <SettingsGroup
          title={
            p.archivedAt
              ? t("settings.project.restore")
              : t("settings.project.archive")
          }
          description={
            p.archivedAt
              ? t("settings.project.restore.description")
              : t("settings.project.archive.description")
          }
          danger={!p.archivedAt}
        >
          <div className="py-4">
            {p.archivedAt ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void save(() =>
                    dispatchAsync(
                      props.dispatch,
                      Project.actions.restoreProject({ at: at() }),
                    ),
                  )
                }
              >
                {t("settings.project.restore")}
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="text-destructive-text"
                onClick={() => setArchiving(true)}
              >
                {t("settings.project.archive")}
              </Button>
            )}
          </div>
        </SettingsGroup>
      )}
      <Dialog open={archiving} onOpenChange={setArchiving}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>
              {t("settings.project.archive.confirmTitle", { name: p.name })}
            </DialogTitle>
            <DialogDescription>
              {t("settings.project.archive.confirmBody")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setArchiving(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setArchiving(false);
                void save(() =>
                  dispatchAsync(
                    props.dispatch,
                    Project.actions.archiveProject({ at: at() }),
                  ),
                );
              }}
            >
              {t("settings.project.archive")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  );
}
