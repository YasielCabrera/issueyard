import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { AppLink, paths } from "../../lib/links.js";
import {
  atLeast,
  type ProjectDocument,
  type Role,
} from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import type { IndexApi } from "../../lib/index-api.js";
import { t } from "../../strings/index.js";
import { CreateProjectDialog } from "../project/create-project-dialog.js";
import { SettingsGroup, SettingsPage } from "./layout.js";

export function WorkspaceProjectsRoute() {
  const { workspace, projects, role } = useWorkspace();
  return (
    <WorkspaceProjects
      slug={workspace.state.global.slug}
      workspaceId={workspace.header.id}
      projects={projects}
      role={role}
      api={useIndexApi()}
    />
  );
}

/** Workspace → Projects (12 §5.9): every project the viewer can read, and New project. */
export function WorkspaceProjects(props: {
  slug: string;
  workspaceId: string;
  projects: ProjectDocument[];
  role: Role | null;
  api: IndexApi | undefined;
}) {
  const [creating, setCreating] = useState(false);
  const canCreate = atLeast(props.role, "admin");
  const sorted = [...props.projects].sort((a, b) =>
    (a.state.global.key ?? "").localeCompare(b.state.global.key ?? ""),
  );
  return (
    <SettingsPage
      title={t("settings.projects")}
      description={t("settings.workspace.projects.description")}
      action={
        canCreate && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus aria-hidden />
            {t("project.create.open")}
          </Button>
        )
      }
    >
      <SettingsGroup
        title={t("settings.workspace.projects.count", { count: sorted.length })}
      >
        <ul className="flex flex-col">
          {sorted.map((project) => {
            const state = project.state.global;
            return (
              <li key={project.header.id}>
                <AppLink
                  href={paths.projectSettings(props.slug, state.key ?? "")}
                  className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-accent"
                >
                  <KeyTile projectKey={state.key ?? ""} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">{state.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {state.key}
                    </span>
                  </span>
                  {state.archivedAt && (
                    <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs">
                      {t("project.archived")}
                    </span>
                  )}
                </AppLink>
              </li>
            );
          })}
        </ul>
      </SettingsGroup>
      <CreateProjectDialog
        open={creating}
        onOpenChange={setCreating}
        api={props.api}
        workspaceId={props.workspaceId}
        onCreated={() => undefined}
      />
    </SettingsPage>
  );
}

/** A project key tile (12 §4.1): `font-mono` 10 px, uppercase, on `muted`. */
export function KeyTile(props: { projectKey: string; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden
      className={
        props.size === "sm"
          ? "flex size-5 shrink-0 items-center justify-center rounded-sm bg-muted font-mono text-[10px] font-semibold uppercase"
          : "flex size-7 shrink-0 items-center justify-center rounded-md bg-muted font-mono text-[10px] font-semibold uppercase"
      }
    >
      {props.projectKey.slice(0, 3)}
    </span>
  );
}
