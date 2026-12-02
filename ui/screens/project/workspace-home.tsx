import { FolderPlus } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button.js";
import { paths, useGo } from "../../lib/links.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { atLeast } from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { EmptyState } from "../../shell/empty-state.js";
import { t } from "../../strings/index.js";
import { CreateProjectDialog } from "./create-project-dialog.js";

/**
 * `/$workspace` of a workspace with no project yet (12 §4.2): "Create your
 * first project", whose button admins and owners see.
 */
export function FirstProject() {
  const { workspace, role, slug } = useWorkspace();
  const api = useIndexApi();
  const go = useGo();
  const [creating, setCreating] = useState(false);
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
