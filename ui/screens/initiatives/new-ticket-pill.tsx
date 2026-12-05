import { Target } from "lucide-react";
import { useCallback } from "react";
import { cn } from "../../lib/utils.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { useTicketWriter } from "../ticket/writer.js";
import { useInitiativesApi } from "./api.js";
import { InitiativePicker } from "./initiative-picker.js";
import { linkProject } from "./link-project.js";

/** The New ticket dialog's Initiative pill. It only picks; `useLinkInitiativeProject` links the project once the ticket exists. */
export function InitiativePill(props: {
  projectId: string;
  value: string | null;
  onChange: (initiativeId: string | null) => void;
}) {
  const data = useOptionalWorkspace();
  if (!data) return null;
  return (
    <InitiativePicker
      workspaceId={data.workspace.header.id}
      projectId={props.projectId}
      value={props.value}
      onChange={(initiativeId) => props.onChange(initiativeId)}
      trigger={({ name, loading }) => (
        <button
          type="button"
          aria-label={t("initiatives.pill.label")}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-sm px-2 text-xs hover:bg-accent",
            name ? "bg-muted" : "text-muted-foreground",
          )}
        >
          <Target aria-hidden className="size-3.5" />
          {props.value
            ? (name ??
              (loading
                ? t("initiatives.picker.loading")
                : t("initiatives.picker.none")))
            : t("initiatives.pill.label")}
        </button>
      )}
    />
  );
}

/**
 * Adds the created ticket's project to its initiative when the initiative
 * doesn't list it (09 "Tickets and projects"), with the toast. The New
 * ticket dialog calls it after the ticket is created, for the final project,
 * so cancelling or changing the project leaves no stray link. Resolves to
 * false when the link failed, which its toast has already said.
 */
export function useLinkInitiativeProject() {
  const data = useOptionalWorkspace();
  const writer = useTicketWriter();
  const api = useInitiativesApi();
  return useCallback(
    async (initiativeId: string, projectId: string): Promise<boolean> => {
      if (!data || !api) return true;
      const detail = await api
        .detail(data.workspace.header.id, initiativeId)
        .catch(() => null);
      if (!detail || detail.initiative.projectIds.includes(projectId))
        return true;
      return linkProject({
        writer,
        initiativeId,
        projectId,
        projectName:
          data.projects.find((p) => p.header.id === projectId)?.state.global
            .name ?? "",
        initiativeName: detail.initiative.title,
      });
    },
    [data, api, writer],
  );
}
