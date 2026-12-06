// Reads the open workspace once for the whole shell. The sidebar, the header
// and the command palette sit outside the `$workspace` route's component, yet
// they show the same projects, views and role as the page, so the shell
// provides workspace-context's WorkspaceProvider itself, from the drive id the
// `$workspace` route's loader resolved. The route then only gates its pages on
// the workspace having loaded (WorkspaceGate).
import type { PHDocument } from "document-model";
import { useRouterState } from "@tanstack/react-router";
import {
  createContext,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ContentSkeleton } from "../shell/content-skeleton.js";
import { rememberWorkspace } from "./links.js";
import { useRecordRecentTicket } from "./recent-tickets.js";
import {
  filesOfType,
  useDocuments,
  useDriveFiles,
  useWorkspaceData,
  type FileNode,
  type WorkspaceData,
} from "./workspace.js";
import { WorkspaceProvider } from "./workspace-context.js";

export const VIEW_TYPE = "ticket-landia/view";

type Loaded = {
  /** The drive the data was read from. */
  driveId: string;
  data: Omit<WorkspaceData, "slug"> | null | undefined;
  views: PHDocument[];
  files: FileNode[] | undefined;
};

/** `loading` until the workspace document arrives; `missing` on a drive without one. */
export type WorkspaceStatus = "none" | "loading" | "missing" | "ready";

const StatusContext = createContext<WorkspaceStatus>("none");
const ViewsContext = createContext<PHDocument[]>([]);
const FilesContext = createContext<FileNode[] | undefined>(undefined);

/**
 * The open workspace drive's file nodes, read once for the whole shell:
 * undefined outside a workspace and until the first listing.
 */
export const useWorkspaceFiles = () => useContext(FilesContext);

/** The saved view documents of the open workspace's drive (06 "Saved views"). */
export const useWorkspaceViews = () => useContext(ViewsContext);

/** Whether the route's workspace has loaded, is loading or isn't one. */
export const useWorkspaceStatus = () => useContext(StatusContext);

/** The `$workspace` route's slug and the drive id its loader resolved. */
function useWorkspaceRoute() {
  return useRouterState({
    select: (state) => {
      const match = state.matches.find((m) => m.routeId === "/_app/$workspace");
      if (!match) return undefined;
      const driveId = (match.loaderData as { driveId?: string } | undefined)
        ?.driveId;
      const slug = (match.params as { workspace?: string }).workspace;
      return driveId && slug ? `${driveId}\n${slug}` : undefined;
    },
  });
}

/**
 * Reads the workspace in a child of its own: the reactor's document hooks
 * suspend while a document loads, and a document that arrives later (a view
 * someone just saved) must not blank the shell, which keeps the last data.
 */
function WorkspaceLoader(props: {
  driveId: string;
  onLoad: (loaded: Loaded) => void;
}) {
  // One listing of the drive feeds the workspace's documents, its views and
  // every screen (useWorkspaceFiles); each listing is its own subscription.
  const files = useDriveFiles(props.driveId);
  const data = useWorkspaceData(props.driveId, files);
  const viewIds = useMemo(
    () => filesOfType(files ?? [], VIEW_TYPE).map((node) => node.id),
    [files],
  );
  const views = useDocuments(viewIds);
  const { onLoad, driveId } = props;
  useEffect(
    () => onLoad({ driveId, data, views, files }),
    [onLoad, driveId, data, views, files],
  );
  return null;
}

/** Provides the workspace of the URL's `$workspace` to everything in the shell. */
export function ShellWorkspace(props: { children: ReactNode }) {
  const route = useWorkspaceRoute();
  const [driveId, slug] = route ? route.split("\n") : [];
  const [loaded, setLoaded] = useState<Loaded>();
  const current = loaded && loaded.driveId === driveId ? loaded : undefined;
  const found = !!current?.data;
  useEffect(() => {
    if (found && slug) rememberWorkspace(slug);
  }, [found, slug]);
  const loader = driveId && slug && (
    <Suspense fallback={null}>
      <WorkspaceLoader key={driveId} driveId={driveId} onLoad={setLoaded} />
    </Suspense>
  );
  const status: WorkspaceStatus = !loader
    ? "none"
    : current?.data === null
      ? "missing"
      : current?.data
        ? "ready"
        : "loading";
  const workspace = current?.data;
  const data = useMemo(
    () => (workspace && slug ? { ...workspace, slug } : null),
    [workspace, slug],
  );
  // One tree in every state: a provider that appears only once the data
  // arrives would remount the header, sidebar and page under it. The
  // context holds `WorkspaceData | null`, and useOptionalWorkspace reads the
  // null; WorkspaceProvider's prop type just doesn't say so.
  return (
    <StatusContext.Provider value={status}>
      {loader}
      <WorkspaceProvider data={data as WorkspaceData}>
        <RecentTicketRecorder />
        <ViewsContext.Provider value={current?.views ?? NO_VIEWS}>
          <FilesContext.Provider value={current?.files}>
            {props.children}
          </FilesContext.Provider>
        </ViewsContext.Provider>
      </WorkspaceProvider>
    </StatusContext.Provider>
  );
}

const NO_VIEWS: PHDocument[] = [];

/** Records the ticket the URL opens, panel or page, for the offline list (06 "Empty and loading states"). */
function RecentTicketRecorder() {
  useRecordRecentTicket();
  return null;
}

/** Saved view documents for tests, which render screens without the shell. */
export function WorkspaceViewsProvider(props: {
  views: PHDocument[];
  children: ReactNode;
}) {
  return (
    <StatusContext.Provider value="ready">
      <ViewsContext.Provider value={props.views}>
        {props.children}
      </ViewsContext.Provider>
    </StatusContext.Provider>
  );
}

/**
 * A workspace page: the skeleton while the workspace loads, `fallback` on a
 * drive that isn't a workspace, else the page.
 */
export function WorkspaceGate(props: {
  fallback: ReactNode;
  children: ReactNode;
}) {
  const status = useWorkspaceStatus();
  if (status === "missing") return <>{props.fallback}</>;
  if (status !== "ready") return <ContentSkeleton />;
  return <>{props.children}</>;
}
