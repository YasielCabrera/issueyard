import { useDispatch } from "@powerhousedao/reactor-browser";
import { Project } from "document-models/project";
import { CommitInput } from "../../components/commit-input.js";
import { StatusIcon } from "../../components/status-icon.js";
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
  type ProjectAction,
  type ProjectDocument,
  type ProjectState,
  type Role,
} from "../../lib/workspace.js";
import { useProject, useWorkspace } from "../../lib/workspace-context.js";
import { t, type MessageKey } from "../../strings/index.js";
import { orderedStatuses } from "../../lib/statuses.js";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useSaveState,
} from "./layout.js";

const OFF = "off";
type Automation = ProjectState["automation"];
type StatusTarget =
  | "agentStartedStatusId"
  | "prOpenedStatusId"
  | "prMergedStatusId";

const TARGETS: [StatusTarget, MessageKey, MessageKey][] = [
  [
    "agentStartedStatusId",
    "settings.project.automation.agentStarted",
    "settings.project.automation.agentStarted.description",
  ],
  [
    "prOpenedStatusId",
    "settings.project.automation.prOpened",
    "settings.project.automation.prOpened.description",
  ],
  [
    "prMergedStatusId",
    "settings.project.automation.prMerged",
    "settings.project.automation.prMerged.description",
  ],
];

export function ProjectAutomationRoute() {
  const project = useProject();
  const { role } = useWorkspace();
  const [, dispatch] = useDispatch(project);
  return (
    <ProjectAutomation project={project} role={role} dispatch={dispatch} />
  );
}

/** Project → Automation (12 §5.9): target statuses, auto-archive days and the sub-ticket rules. */
export function ProjectAutomation(props: {
  project: ProjectDocument;
  role: Role | null;
  dispatch: Dispatch<ProjectAction>;
}) {
  const { state, save } = useSaveState();
  const p = props.project.state.global;
  const automation = p.automation;
  const canEdit = atLeast(props.role, "admin");
  const statuses = orderedStatuses(p.statuses);
  const set = (patch: Partial<Automation>) =>
    void save(() =>
      dispatchAsync(
        props.dispatch,
        Project.actions.setAutomation({
          automation: {
            agentStartedStatusId: automation.agentStartedStatusId,
            prOpenedStatusId: automation.prOpenedStatusId,
            prMergedStatusId: automation.prMergedStatusId,
            autoArchive: {
              completedDays: automation.autoArchive.completedDays,
              canceledDays: automation.autoArchive.canceledDays,
            },
            completeParentWhenChildrenDone:
              automation.completeParentWhenChildrenDone,
            closeChildrenWhenParentCloses:
              automation.closeChildrenWhenParentCloses,
            ...patch,
          },
          at: at(),
        }),
      ),
    );
  const days = (field: "completedDays" | "canceledDays", value: string) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0) return;
    set({ autoArchive: { ...automation.autoArchive, [field]: n } });
  };
  return (
    <SettingsPage
      title={t("settings.automation")}
      description={t("settings.project.automation.description")}
      save={state}
    >
      <SettingsGroup
        title={t("settings.project.automation.statuses")}
        description={canEdit ? undefined : t("settings.adminsOnly")}
      >
        {TARGETS.map(([field, label, description]) => (
          <SettingsRow
            key={field}
            label={t(label)}
            description={t(description)}
          >
            <Select
              disabled={!canEdit}
              value={automation[field] ?? OFF}
              onValueChange={(value) =>
                set({ [field]: value === OFF ? null : value })
              }
            >
              <SelectTrigger size="sm" className="w-full" aria-label={t(label)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={OFF}>{t("common.off")}</SelectItem>
                {statuses.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    <StatusIcon category={s.category} color={s.color} />
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
        ))}
      </SettingsGroup>
      <SettingsGroup
        title={t("settings.project.automation.archive")}
        description={t("settings.project.automation.archive.description")}
      >
        <SettingsRow
          label={t("settings.project.automation.completedDays")}
          htmlFor="completed-days"
        >
          <CommitInput
            id="completed-days"
            inputMode="numeric"
            disabled={!canEdit}
            value={String(automation.autoArchive.completedDays)}
            onCommit={(v) => days("completedDays", v)}
          />
        </SettingsRow>
        <SettingsRow
          label={t("settings.project.automation.canceledDays")}
          htmlFor="canceled-days"
        >
          <CommitInput
            id="canceled-days"
            inputMode="numeric"
            disabled={!canEdit}
            value={String(automation.autoArchive.canceledDays)}
            onCommit={(v) => days("canceledDays", v)}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t("settings.project.automation.subTickets")}>
        <SettingsRow
          label={t("settings.project.automation.completeParent")}
          description={t(
            "settings.project.automation.completeParent.description",
          )}
          htmlFor="complete-parent"
        >
          <Switch
            id="complete-parent"
            disabled={!canEdit}
            checked={automation.completeParentWhenChildrenDone}
            onCheckedChange={(on) =>
              set({ completeParentWhenChildrenDone: on })
            }
          />
        </SettingsRow>
        <SettingsRow
          label={t("settings.project.automation.closeChildren")}
          description={t(
            "settings.project.automation.closeChildren.description",
          )}
          htmlFor="close-children"
        >
          <Switch
            id="close-children"
            disabled={!canEdit}
            checked={automation.closeChildrenWhenParentCloses}
            onCheckedChange={(on) => set({ closeChildrenWhenParentCloses: on })}
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsPage>
  );
}
