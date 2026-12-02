import { FolderPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button.js";
import { paths, useGo } from "../../lib/links.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { atLeast, type ProjectDocument } from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { EmptyState } from "../../shell/empty-state.js";
import { t } from "../../strings/index.js";
import { CreateProjectDialog } from "./create-project-dialog.js";

/** The project `/$workspace` opens: the default project, else the first by key. */
export function homeProject(
  projects: ProjectDocument[],
  defaultProjectId: string | null,
) {
  const open = projects.filter((p) => !p.state.global.archivedAt);
  return (
    open.find((p) => p.header.id === defaultProjectId) ??
    [...open].sort((a, b) =>
      (a.state.global.key ?? "").localeCompare(b.state.global.key ?? ""),
    )[0]
  );
}

/**
 * `/$workspace` in M1 (12 §4.2): with no project, "Create your first
 * project"; with one, its board.
 */
export function WorkspaceHome() {
  const { workspace, projects, role } = useWorkspace();
  const api = useIndexApi();
  const go = useGo();
  const [creating, setCreating] = useState(false);
  const slug = workspace.state.global.slug;
  const target = homeProject(
    projects,
    workspace.state.global.settings.defaultProjectId ?? null,
  );
  const targetKey = target?.state.global.key;
  useEffect(() => {
    if (targetKey) go(paths.project(slug, targetKey), { replace: true });
  }, [go, slug, targetKey]);
  if (target) return null;
  return (
    <>
      <EmptyState
        icon={FolderPlus}
        title={t("project.first.title")}
        description={t("project.first.body")}
        action={
          atLeast(role, "admin") && (
            <Button size="sm" onClick={() => setCreating(true)}>
              {t("project.first.action")}
            </Button>
          )
        }
      />
      <CreateProjectDialog
        open={creating}
        onOpenChange={setCreating}
        api={api}
        workspaceId={workspace.header.id}
        onCreated={(created) => go(paths.project(slug, created.key))}
      />
    </>
  );
}
