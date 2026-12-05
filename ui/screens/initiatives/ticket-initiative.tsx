import { Ticket } from "document-models/ticket";
import { Target } from "lucide-react";
import { at } from "../../lib/dispatch.js";
import { t } from "../../strings/index.js";
import { Row, Trigger, type PropertyProps } from "../ticket/properties.js";
import { permissions } from "../ticket/scope.js";
import { InitiativePicker } from "./initiative-picker.js";
import { linkProject } from "./link-project.js";

/** The ticket's Initiative property (09 "Tickets and projects"); hidden when the project's initiatives are off. */
export function InitiativeProperty(props: PropertyProps) {
  const { scope, edit, layout } = props;
  const project = scope.project?.state.global;
  if (!project?.features.initiatives) return null;
  const can = permissions(scope);
  const ticket = scope.ticket.state.global;
  return (
    <Row layout={layout} label={t("initiatives.picker.label")}>
      <InitiativePicker
        workspaceId={scope.workspace.header.id}
        projectId={ticket.projectId}
        value={ticket.initiativeId ?? null}
        disabled={!can.edit}
        onChange={(initiativeId, alsoLinkProject, initiativeName) => {
          void (async () => {
            if (initiativeId && alsoLinkProject) {
              const linked = await linkProject({
                writer: scope.writer,
                initiativeId,
                projectId: ticket.projectId,
                projectName: project.name,
                initiativeName: initiativeName ?? null,
              });
              if (!linked) return;
            }
            await edit.edit(
              Ticket.actions.setInitiative({ initiativeId, at: at() }),
            );
          })();
        }}
        trigger={({ name, loading }) => (
          <Trigger
            layout={layout}
            label={t("initiatives.picker.label")}
            readOnly={!can.edit}
            muted={!name}
          >
            <Target aria-hidden className="size-3.5" />
            <span className="truncate">
              {name ??
                (loading
                  ? t("initiatives.picker.loading")
                  : t("initiatives.picker.none"))}
            </span>
          </Trigger>
        )}
      />
    </Row>
  );
}
