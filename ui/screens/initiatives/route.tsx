import { useDocumentById } from "@powerhousedao/reactor-browser";
import { useDispatch } from "../../lib/reactor.js";
import { SearchX } from "lucide-react";
import { Suspense } from "react";
import { useWorkspaceFiles } from "../../lib/workspace-shell.js";
import { filesOfType } from "../../lib/workspace.js";
import { ContentSkeleton } from "../../shell/content-skeleton.js";
import { EmptyState } from "../../shell/empty-state.js";
import { NotFound } from "../../shell/not-found.js";
import { t } from "../../strings/index.js";
import { useViewsWorkspace } from "../views/data/use-workspace.js";
import { InitiativeDetail } from "./detail.js";
import { INITIATIVE_TYPE, type InitiativeDocument } from "./documents.js";
import { InitiativesList } from "./list.js";

/** The workspace Initiatives page. */
export function InitiativesRoute() {
  return <InitiativesList />;
}

/** A project's Initiatives page: the list filtered to it (09 "Initiatives list"). */
export function ProjectInitiativesRoute(props: { projectKey: string }) {
  const data = useViewsWorkspace();
  if (!data) return <ContentSkeleton />;
  const project = data.projects.find(
    (p) => p.key.toLowerCase() === props.projectKey.toLowerCase(),
  );
  if (!project) return <NotFound />;
  return <InitiativesList projectId={project.id} />;
}

/** One initiative, read from its document in the workspace drive. */
export function InitiativeRoute(props: { initiativeId: string }) {
  const files = useWorkspaceFiles();
  if (!files) return <ContentSkeleton />;
  const known = filesOfType(files, INITIATIVE_TYPE).some(
    (node) => node.id === props.initiativeId,
  );
  if (!known)
    return (
      <EmptyState
        icon={SearchX}
        title={t("initiatives.detail.notFound")}
        description=""
      />
    );
  return (
    <Suspense fallback={<ContentSkeleton />}>
      <Live id={props.initiativeId} />
    </Suspense>
  );
}

function Live(props: { id: string }) {
  const [document] = useDocumentById(props.id);
  const [live, dispatch] = useDispatch(document);
  if (!document) return <ContentSkeleton />;
  const current: unknown = live ?? document;
  return (
    <InitiativeDetail
      document={current as InitiativeDocument}
      dispatch={dispatch}
    />
  );
}
