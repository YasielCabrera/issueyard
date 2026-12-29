// Reads the open workspace once for the whole shell. The sidebar, the header
// and the command palette sit outside the `$workspace` route's component, yet
// they show the same projects, views and role as the page, so the shell
// provides workspace-context's WorkspaceProvider itself, from the drive id the
// `$workspace` route's loader resolved. The route then only gates its pages on
// the workspace having loaded (WorkspaceGate).
import { Failure } from "../components/failure.js";
import { Button } from "../components/ui/button.js";
import { RecoverDrafts } from "../embedded/recover-drafts.js";
import { useLateChanges } from "./late-changes.js";
import { useDriveSession } from "./drive-context.js";
import { driveTargets, scopeDrive } from "./drive-session.js";
import { driveText } from "../strings/drive.js";
import type { PHDocument } from "document-model";
import { useRouterState } from "@tanstack/react-router";
import {
  createContext,
  Fragment,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ContentSkeleton } from "../shell/content-skeleton.js";
import { rememberWorkspace } from "./links.js";
import { useRecordRecentIssue } from "./recent-issues.js";
import {
  filesOfType,
  useDocuments,
  useDriveFiles,
  useWorkspaceData,
  type FileNode,
  type WorkspaceData,
} from "./workspace.js";
import { RestrictedProjects } from "./restricted-projects.js";
import { useOrganizationAccess } from "./organization-access.js";
import {
  organizationKey,
  browserProfile,
  sessionAddress,
} from "./browser-profile.js";
import {
  journal,
  createJournal,
  JournalContext,
} from "../screens/issue/journal.js";
import { WorkspaceAttachments } from "./workspace-attachments.js";
import { RecoverIssues } from "../screens/issue/writer.js";
import {
  useOptionalWorkspace,
  WorkspaceProvider,
} from "./workspace-context.js";

export const VIEW_TYPE = "issueyard/view";

type Loaded = {
  /** The drive the data was read from. */
  driveId: string;
  problem?: string;
  data: Omit<WorkspaceData, "slug"> | null | undefined;
  views: PHDocument[];
  files: FileNode[] | undefined;
};

/** `loading` until the workspace document arrives; `missing` on a drive without one. */
export type WorkspaceStatus = "none" | "loading" | "missing" | "ready";

const Unavailable = createContext<string | undefined>(undefined);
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
  useLateChanges(files);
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
  const installed = useDriveSession();
  const { blocked: denied } = useOrganizationAccess(
    installed ? undefined : sessionAddress(),
    driveId,
  );
  const bound = installed?.owner;
  const address = installed?.address;
  const scoped = useMemo(() => {
    if (!bound || loaded?.driveId !== driveId) return loaded;
    if (bound.driveId !== driveId) return { ...loaded, data: null };
    if (!loaded.files?.length) return { ...loaded, data: undefined };
    if (!loaded.data) return loaded;
    if (loaded.data.me !== address || !loaded.data.role)
      return {
        ...loaded,
        data: null,
        problem: driveText("drive.membership.missing"),
      };
    try {
      return { ...loaded, data: scopeDrive(loaded.data, bound) };
    } catch {
      return {
        ...loaded,
        data: null,
        problem: driveText("drive.membership.conflict"),
      };
    }
  }, [loaded, bound, address, driveId]);
  const blocked =
    denied ?? (scoped && "problem" in scoped ? scoped.problem : undefined);
  const current =
    !blocked && scoped && scoped.driveId === driveId ? scoped : undefined;
  const found = !!current?.data;
  useEffect(() => {
    if (!bound && found && slug) rememberWorkspace(slug);
  }, [bound, found, slug]);
  const loader = !denied &&
    driveId &&
    slug &&
    (!bound || driveId === bound.driveId) && (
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
  const writes = installed?.writes;
  const files = current?.files;
  useLayoutEffect(() => {
    if (!writes) return;
    writes.bind(data && files ? driveTargets(data, files) : undefined);
    return () => writes.bind(undefined);
  }, [writes, data, files]);
  const owner = data?.workspace.state.global.switchboard;
  const journalKey = browserProfile()
    ? organizationKey(
        "issueyard:journal:v2",
        data?.workspace.header.id ?? "",
        data?.driveId ?? "",
        JSON.stringify([owner?.url, owner?.appKey]),
      ) + ":"
    : undefined;
  const changes = useMemo(
    () => (journalKey ? createJournal(journalKey) : journal),
    [journalKey],
  );
  // One tree in every state: a provider that appears only once the data
  // arrives would remount the header, sidebar and page under it. The
  // context holds `WorkspaceData | null`, and useOptionalWorkspace reads the
  // null; WorkspaceProvider's prop type just doesn't say so.
  const Projects = bound ? Fragment : RestrictedProjects;
  return (
    <Unavailable.Provider value={blocked}>
      <StatusContext.Provider value={status}>
        {loader}
        <WorkspaceProvider data={data as WorkspaceData}>
          <RecentIssueRecorder />
          <ViewsContext.Provider value={current?.views ?? NO_VIEWS}>
            <FilesContext.Provider value={current?.files}>
              <Projects>
                <WorkspaceAttachments>
                  <JournalContext.Provider value={changes}>
                    {props.children}
                  </JournalContext.Provider>
                </WorkspaceAttachments>
              </Projects>
            </FilesContext.Provider>
          </ViewsContext.Provider>
        </WorkspaceProvider>
      </StatusContext.Provider>
    </Unavailable.Provider>
  );
}

export function Recovery() {
  const installed = useDriveSession();
  const data = useOptionalWorkspace();
  return data ? (
    <>
      <RecoverIssues key={data.driveId} scope={data} />
      {installed && <RecoverDrafts key={data.driveId} scope={data} />}
    </>
  ) : null;
}

const NO_VIEWS: PHDocument[] = [];

/** Records the issue the URL opens, panel or page, for the offline list (06 "Empty and loading states"). */
function RecentIssueRecorder() {
  useRecordRecentIssue();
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
  loading?: ReactNode;
  fallback: ReactNode;
  children: ReactNode;
}) {
  const status = useWorkspaceStatus();
  const blocked = useContext(Unavailable);
  if (blocked)
    return (
      <div className="mx-auto w-full max-w-lg p-8">
        <Failure
          size="page"
          role="status"
          title={driveText("drive.setup.unopened")}
          text={blocked}
          action={
            <Button variant="outline" onClick={() => window.location.reload()}>
              {driveText("drive.setup.retry")}
            </Button>
          }
        />
      </div>
    );
  if (status === "missing") return <>{props.fallback}</>;
  if (status !== "ready") return props.loading ?? <ContentSkeleton />;
  return <>{props.children}</>;
}
