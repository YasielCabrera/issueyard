// The open workspace as the list screens, the sidebar and the palette read it
// from the browser reactor: its drive, the workspace document, its projects,
// members, agents, saved views and the viewer's role. The index client for
// the workspace's Switchboard is provided beside it.
import {
  ambientRenownTokenProvider,
  makeDriveSlug,
  useDefaultDrivesUrl,
  useDocumentsByIds,
  useDriveNodes,
  useDrives,
  useUser,
} from "@powerhousedao/reactor-browser";
import type { PHDocument } from "document-model";
import type { ReactNode } from "react";
import {
  Suspense,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { WorkspaceV1 } from "../../document-models/index.js";
import {
  agentsOf,
  membersOf,
  projectInfo,
  type Role,
  type WorkspaceData,
} from "../screens/views/model/workspace.js";
import { localSwitchboardOrigin } from "./first-run.js";
import {
  createHttpIndexClient,
  IndexClientProvider,
  type IndexClient,
} from "./index-client.js";

type WorkspaceGlobal = PHDocument["state"] & {
  global: ReturnType<typeof WorkspaceV1.utils.createState>["global"];
};

type FileNode = { id: string; kind: string; documentType?: string };

/**
 * The documents of one type in a drive, live: a workspace drive is a
 * reactor-drive, whose file nodes live in the read model behind
 * `useDriveNodes`, and the reactor client loads each document by id.
 * Undefined until the node listing has loaded.
 */
export function useDriveDocuments(
  driveId: string | undefined,
  documentType: string,
): PHDocument[] | undefined {
  const nodes = useDriveNodes(driveId) as FileNode[] | undefined;
  const ids = useMemo(
    () =>
      (nodes ?? [])
        .filter(
          (node) => node.kind === "file" && node.documentType === documentType,
        )
        .map((node) => node.id),
    [nodes, documentType],
  );
  const documents = useDocumentsByIds(ids);
  return nodes ? documents : undefined;
}

/** The drive whose slug is `slug`, once drives have arrived. */
export function useWorkspaceDrive(slug: string) {
  const drives = useDrives();
  return drives?.find(
    (drive) => makeDriveSlug(drive) === slug || drive.header.slug === slug,
  );
}

function roleOf(
  viewer: string | undefined,
  rosters: PHDocument[],
  ids: Record<string, string>,
): Role {
  if (!viewer) return "GUEST";
  const holds = (id: string | undefined) => {
    const roster = rosters.find((r) => r.header.id === id);
    const members = (
      roster?.state as { global?: { members?: unknown } } | undefined
    )?.global?.members;
    return (
      Array.isArray(members) &&
      members.some((m) => String(m).toLowerCase() === viewer)
    );
  };
  if (holds(ids.owners)) return "OWNER";
  if (holds(ids.admins)) return "ADMIN";
  if (holds(ids.guests)) return "GUEST";
  // A member roster, or rosters this Connect can't read: the drive let the viewer in.
  return "MEMBER";
}

const WorkspaceContext = createContext<WorkspaceData | null>(null);
const ViewsContext = createContext<PHDocument[]>([]);
const LoadingContext = createContext(false);

/** Reads the workspace for `slug`; null until its documents have loaded. */
export function useWorkspaceDataFor(slug: string): {
  data: WorkspaceData | null;
  views: PHDocument[];
  loading: boolean;
} {
  const drive = useWorkspaceDrive(slug);
  const user = useUser();
  const workspaces = useDriveDocuments(
    drive?.header.id,
    "ticket-landia/workspace",
  );
  const workspace = workspaces?.[0];
  const state = (workspace?.state as WorkspaceGlobal | undefined)?.global;
  const projectIds = useMemo(
    () => state?.projects.map((p) => p.projectId) ?? [],
    [state?.projects],
  );
  const rosterIds = useMemo(
    () => (state ? Object.values(state.rosters).filter(Boolean) : []),
    [state],
  );
  const projectDocs = useDocumentsByIds(projectIds);
  const rosterDocs = useDocumentsByIds(rosterIds);
  const views = useDriveDocuments(drive?.header.id, "ticket-landia/view") ?? [];
  const viewer = user?.address?.toLowerCase();

  const data = useMemo<WorkspaceData | null>(() => {
    if (!drive || !workspace || !state) return null;
    const projects = projectDocs
      .filter((doc) => doc.header.documentType === "ticket-landia/project")
      .map((doc) =>
        projectInfo(
          doc.header.id,
          (
            doc.state as unknown as {
              global: Parameters<typeof projectInfo>[1];
            }
          ).global,
        ),
      )
      .filter((p) => p.key);
    return {
      driveId: drive.header.id,
      workspaceId: workspace.header.id,
      slug,
      name: state.name,
      projects,
      members: membersOf(state),
      agents: agentsOf(state),
      viewer,
      role: roleOf(viewer, rosterDocs, state.rosters),
    };
  }, [drive, workspace, state, projectDocs, rosterDocs, viewer, slug]);
  return {
    data,
    views,
    loading: !data && (!drive || workspaces === undefined || !!workspace),
  };
}

export function WorkspaceProvider(props: {
  data: WorkspaceData;
  views: PHDocument[];
  children: ReactNode;
}) {
  const client = useWorkspaceIndexClient();
  return (
    <WorkspaceContext.Provider value={props.data}>
      <ViewsContext.Provider value={props.views}>
        <IndexClientProvider client={client}>
          {props.children}
        </IndexClientProvider>
      </ViewsContext.Provider>
    </WorkspaceContext.Provider>
  );
}

/**
 * Provides the workspace of the route's `$workspace` param to the whole
 * shell: the sidebar, the palette and the pages read the same data.
 */
export function WorkspaceRoot(props: {
  slug: string | undefined;
  children: ReactNode;
}) {
  if (!props.slug) return <>{props.children}</>;
  return (
    <WorkspaceRootFor slug={props.slug}>{props.children}</WorkspaceRootFor>
  );
}

type Loaded = ReturnType<typeof useWorkspaceDataFor>;

/**
 * Reads the workspace in a child of its own: the reactor's document hooks
 * suspend while a document loads, and a new document (a view someone just
 * saved) must not blank the shell. The shell keeps the last data meanwhile.
 */
function WorkspaceLoader(props: {
  slug: string;
  onLoad: (loaded: Loaded) => void;
}) {
  const loaded = useWorkspaceDataFor(props.slug);
  const { onLoad } = props;
  useEffect(
    () => onLoad(loaded),
    // The fields stand for the object, which is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loaded.data, loaded.views, loaded.loading, onLoad],
  );
  return null;
}

function WorkspaceRootFor(props: { slug: string; children: ReactNode }) {
  const [loaded, setLoaded] = useState<Loaded>({
    data: null,
    views: [],
    loading: true,
  });
  const { data, views, loading } = loaded;
  const loader = (
    <Suspense fallback={null}>
      <WorkspaceLoader key={props.slug} slug={props.slug} onLoad={setLoaded} />
    </Suspense>
  );
  const content = (
    <LoadingContext.Provider value={loading}>
      {props.children}
    </LoadingContext.Provider>
  );
  if (!data || data.slug !== props.slug)
    return (
      <>
        {loader}
        <LoadingContext.Provider
          value={loading || (!!data && data.slug !== props.slug)}
        >
          {props.children}
        </LoadingContext.Provider>
      </>
    );
  return (
    <>
      {loader}
      <WorkspaceProvider data={data} views={views}>
        {content}
      </WorkspaceProvider>
    </>
  );
}

/** Whether the route's workspace is still loading its documents. */
export const useWorkspaceLoading = () => useContext(LoadingContext);

/** The open workspace; null outside a workspace route. */
export const useWorkspace = () => useContext(WorkspaceContext);
/** The saved view documents of the open workspace's drive. */
export const useWorkspaceViews = () => useContext(ViewsContext);

/**
 * The index client of this Connect's Switchboard: the desktop's local one,
 * read from the runtime config's default drive (18 "Endpoint routing").
 * Null on a Connect without one.
 */
function useWorkspaceIndexClient(): IndexClient | null {
  const origin = localSwitchboardOrigin(useDefaultDrivesUrl());
  return useMemo(
    () =>
      origin
        ? createHttpIndexClient({ origin, token: ambientRenownTokenProvider })
        : null,
    [origin],
  );
}
