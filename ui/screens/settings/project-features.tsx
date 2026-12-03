import { useDispatch } from "@powerhousedao/reactor-browser";
import { Project } from "document-models/project";
import { Switch } from "../../components/ui/switch.js";
import { at, dispatchAsync, type Dispatch } from "../../lib/dispatch.js";
import {
  atLeast,
  type ProjectAction,
  type ProjectDocument,
  type Role,
} from "../../lib/workspace.js";
import { useProject, useWorkspace } from "../../lib/workspace-context.js";
import { t, type MessageKey } from "../../strings/index.js";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useSaveState,
} from "./layout.js";

type Feature = "cycles" | "initiatives" | "estimates" | "subTickets";

const FEATURES: [Feature, MessageKey, MessageKey][] = [
  [
    "subTickets",
    "settings.project.features.subTickets",
    "settings.project.features.subTickets.description",
  ],
  [
    "estimates",
    "settings.project.features.estimates",
    "settings.project.features.estimates.description",
  ],
  [
    "cycles",
    "settings.project.features.cycles",
    "settings.project.features.cycles.description",
  ],
  [
    "initiatives",
    "settings.project.features.initiatives",
    "settings.project.features.initiatives.description",
  ],
];

export function ProjectFeaturesRoute() {
  const project = useProject();
  const { role } = useWorkspace();
  const [, dispatch] = useDispatch(project);
  return <ProjectFeatures project={project} role={role} dispatch={dispatch} />;
}

/** Project → Features (05): turning one off hides its controls and keeps values. */
export function ProjectFeatures(props: {
  project: ProjectDocument;
  role: Role | null;
  dispatch: Dispatch<ProjectAction>;
}) {
  const { state, save } = useSaveState();
  const features = props.project.state.global.features;
  const canEdit = atLeast(props.role, "admin");
  return (
    <SettingsPage
      title={t("settings.features")}
      description={t("settings.project.features.description")}
      save={state}
    >
      <SettingsGroup
        title={t("settings.features")}
        description={canEdit ? undefined : t("settings.adminsOnly")}
      >
        {FEATURES.map(([feature, label, description]) => (
          <SettingsRow
            key={feature}
            label={t(label)}
            description={t(description)}
            htmlFor={`feature-${feature}`}
          >
            <Switch
              id={`feature-${feature}`}
              disabled={!canEdit}
              checked={features[feature]}
              onCheckedChange={(on) =>
                void save(() =>
                  dispatchAsync(
                    props.dispatch,
                    Project.actions.setFeatures({
                      features: {
                        cycles: features.cycles,
                        initiatives: features.initiatives,
                        estimates: features.estimates,
                        subTickets: features.subTickets,
                        [feature]: on,
                      },
                      at: at(),
                    }),
                  ),
                )
              }
            />
          </SettingsRow>
        ))}
      </SettingsGroup>
    </SettingsPage>
  );
}
