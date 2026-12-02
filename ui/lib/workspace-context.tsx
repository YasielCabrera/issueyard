import { createContext, useContext, useEffect, type ReactNode } from "react";
import { ContentSkeleton } from "../shell/content-skeleton.js";
import { NotFound } from "../shell/not-found.js";
import { rememberWorkspace } from "./links.js";
import {
  useWorkspaceData,
  type ProjectDocument,
  type WorkspaceData,
} from "./workspace.js";

const WorkspaceContext = createContext<WorkspaceData | null>(null);

/** Gives the screens under a workspace route its documents and the caller's role. */
export function WorkspaceProvider(props: {
  data: WorkspaceData;
  children: ReactNode;
}) {
  return (
    <WorkspaceContext.Provider value={props.data}>
      {props.children}
    </WorkspaceContext.Provider>
  );
}

/** The workspace of the current route. Throws outside a workspace route. */
export function useWorkspace(): WorkspaceData {
  const data = useContext(WorkspaceContext);
  if (!data) throw new Error("useWorkspace outside a workspace route");
  return data;
}

/** The workspace of the current route, or null outside one. */
export const useOptionalWorkspace = () => useContext(WorkspaceContext);

/**
 * Reads the workspace drive `driveId` and provides it to the screens under
 * it. Shows the content skeleton until the workspace document has arrived.
 */
export function WorkspaceScope(props: {
  driveId: string;
  children: ReactNode;
  /** What a drive with no workspace document shows. */
  fallback: ReactNode;
}) {
  const data = useWorkspaceData(props.driveId);
  const slug = data?.workspace.state.global.slug;
  useEffect(() => {
    if (slug) rememberWorkspace(slug);
  }, [slug]);
  if (data === null) return <>{props.fallback}</>;
  if (!data) return <ContentSkeleton />;
  return <WorkspaceProvider data={data}>{props.children}</WorkspaceProvider>;
}

const ProjectContext = createContext<ProjectDocument | null>(null);

/** The project whose key is in the URL, case-insensitively; not found otherwise. */
export function ProjectScope(props: {
  projectKey: string;
  children: ReactNode;
}) {
  const projects = useOptionalWorkspace()?.projects ?? [];
  const key = props.projectKey.toUpperCase();
  const project = projects.find(
    (p) => (p.state.global.key ?? "").toUpperCase() === key,
  );
  if (!project) return <NotFound />;
  return (
    <ProjectContext.Provider value={project}>
      {props.children}
    </ProjectContext.Provider>
  );
}

/**
 * A screen of a workspace route, or `placeholder` on a drive that isn't a
 * workspace, such as the standalone Connect's default drive.
 */
export function workspaceScreen(
  Screen: () => ReactNode,
  placeholder: ReactNode,
) {
  return function WorkspaceScreen() {
    return useOptionalWorkspace() ? <Screen /> : <>{placeholder}</>;
  };
}

/** The project of the current route. Throws outside a project route. */
export function useProject(): ProjectDocument {
  const project = useContext(ProjectContext);
  if (!project) throw new Error("useProject outside a project route");
  return project;
}
