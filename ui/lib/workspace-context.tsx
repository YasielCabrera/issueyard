import { createContext, useContext, type ReactNode } from "react";
import type { WorkspaceData } from "./workspace.js";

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
