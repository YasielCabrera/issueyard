// The standalone shell combines separately authorized collections. The
// installable editor never mounts this component or requests these drives.
import { getPHStore } from "@powerhousedao/reactor-browser";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { attachBrowserDrive } from "./browser-drive.js";
import { useIndexApi, useServiceOrigin } from "./use-index-api.js";
import { attachOnSwitchboard, keepsLocalCopy } from "./window-reactor.js";
import {
  useOptionalWorkspace,
  WorkspaceProvider,
} from "./workspace-context.js";
import {
  filesOfType,
  ISSUE_TYPE,
  PLAN_TYPE,
  PROJECT_TYPE,
  ROSTER_TYPE,
  WORKSPACE_TYPE,
  useDocuments,
  useDriveFiles,
  type IssueDocument,
  type PlanDocument,
  type ProjectDocument,
  type WorkspaceData,
  type WorkspaceState,
} from "./workspace.js";

type Registration = WorkspaceState["projects"][number];
type Slice = Pick<WorkspaceData, "projects" | "issues" | "plans">;
const empty: string[] = [];

function load(key: string) {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(list) && list.every((id) => typeof id === "string")
      ? list
      : empty;
  } catch {
    return empty;
  }
}
export function validateProjectSlice(
  workspaceId: string,
  registration: Registration,
  slice: Slice,
): Slice | undefined {
  const project = slice.projects.at(0);
  if (
    slice.projects.length !== 1 ||
    !project ||
    project.header.id !== registration.projectId ||
    !project.state.global.restricted ||
    !registration.restricted ||
    !registration.rosterId ||
    project.state.global.rosterId !== registration.rosterId ||
    project.state.global.workspaceId !== workspaceId
  )
    return;
  const issues = slice.issues.filter(
    (issue) => issue.state.global.projectId === registration.projectId,
  );
  const visible = new Set(issues.map((i) => i.header.id));
  return {
    projects: [project],
    issues,
    plans: slice.plans.filter((plan) => visible.has(plan.state.global.issueId)),
  };
}

function ProjectLoader({
  entry,
  workspaceId,
  onLoad,
}: {
  entry: Registration;
  workspaceId: string;
  onLoad: (id: string, data?: Slice) => void;
}) {
  const files = useDriveFiles(entry.driveId);
  const ids = (type: string) => filesOfType(files ?? [], type).map((f) => f.id);
  const projects = useDocuments(ids(PROJECT_TYPE)) as ProjectDocument[];
  const issues = useDocuments(ids(ISSUE_TYPE)) as IssueDocument[];
  const plans = useDocuments(ids(PLAN_TYPE)) as PlanDocument[];
  const valid =
    !!files &&
    !ids(WORKSPACE_TYPE).length &&
    !!entry.rosterId &&
    ids(ROSTER_TYPE).includes(entry.rosterId);
  useEffect(() => {
    onLoad(
      entry.driveId,
      valid
        ? validateProjectSlice(workspaceId, entry, { projects, issues, plans })
        : undefined,
    );
    return () => onLoad(entry.driveId);
  }, [entry, onLoad, workspaceId, valid, projects, issues, plans]);
  return null;
}

export function RestrictedProjects({ children }: { children: ReactNode }) {
  const workspace = useOptionalWorkspace();
  const api = useIndexApi("owner");
  const origin = useServiceOrigin("owner");
  const id = workspace?.workspace.header.id;
  const address = workspace?.me;
  const driveId = workspace?.driveId;
  const role = workspace?.role;
  const state = workspace?.workspace.state.global;
  const key =
    "issueyard:projects:v1:" +
    JSON.stringify([
      address,
      origin,
      state?.switchboard.appKey,
      id,
      driveId,
      role,
    ]);
  const registered = useMemo(
    () =>
      state?.projects.filter(
        (entry) =>
          entry.restricted &&
          entry.rosterId &&
          entry.driveId &&
          entry.driveId !== driveId &&
          !state.projects.some(
            (other) =>
              other !== entry &&
              (other.projectId === entry.projectId ||
                other.driveId === entry.driveId),
          ),
      ) ?? [],
    [driveId, state],
  );
  const [grants, setGrants] = useState<{ key: string; ids: string[] }>();
  const allowed = useMemo(
    () => (grants?.key === key ? grants.ids : load(key)),
    [key, grants],
  );
  const [slices, setSlices] = useState<{
    key: string;
    values: Map<string, Slice>;
  }>();
  const update = useCallback(
    (drive: string, slice?: Slice) => {
      setSlices((previous) => {
        const values = new Map(previous?.key === key ? previous.values : []);
        if (slice) values.set(drive, slice);
        else values.delete(drive);
        return { key, values };
      });
    },
    [key],
  );
  useEffect(() => {
    if (
      !api ||
      !origin ||
      !id ||
      !driveId ||
      !address ||
      !role ||
      !registered.length
    )
      return;
    let live = true;
    let running = false;
    const current = () =>
      live && getPHStore()?.renown?.user?.address.toLowerCase() === address;
    const refresh = async () => {
      if (running || !current()) return;
      running = true;
      try {
        const rows = (await api.myMemberships()).filter(
          (m) => m.workspaceId === id || m.driveId === driveId,
        );
        if (!current()) return;
        const ids =
          rows.length === 1 &&
          rows[0].workspaceId === id &&
          rows[0].driveId === driveId
            ? registered
                .filter((p) => rows[0].restrictedDriveIds.includes(p.driveId))
                .map((p) => p.driveId)
            : [];
        setGrants({ key, ids });
        localStorage.setItem(key, JSON.stringify(ids));
        for (const drive of ids) {
          if (!current()) return;
          if (getPHStore()?.drives?.some((item) => item.header.id === drive))
            continue;
          if (keepsLocalCopy()) {
            if (state?.switchboard.appKey)
              await attachBrowserDrive(
                { origin, appKey: state.switchboard.appKey },
                drive,
                current,
              );
          } else await attachOnSwitchboard(origin, drive);
        }
      } catch {
        // A failed request does not revoke a previously verified offline grant.
      } finally {
        running = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 30000);
    const retry = () => void refresh();
    window.addEventListener("online", retry);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [
    api,
    origin,
    id,
    driveId,
    address,
    role,
    registered,
    key,
    state?.switchboard.appKey,
  ]);
  const visible = useMemo(
    () =>
      address && role && origin
        ? registered.filter((p) => allowed.includes(p.driveId))
        : [],
    [role, address, origin, registered, allowed],
  );
  const combined = useMemo(() => {
    if (!workspace || !registered.length) return workspace;
    const selected = visible.flatMap((p) => {
      const held =
        slices?.key === key ? slices.values.get(p.driveId) : undefined;
      const slice =
        held && validateProjectSlice(workspace.workspace.header.id, p, held);
      return slice ? [slice] : [];
    });
    const projects = workspace.projects.filter(
      (p) => !p.state.global.restricted,
    );
    const open = new Set(projects.map((p) => p.header.id));
    const issues = workspace.issues.filter((i) =>
      open.has(i.state.global.projectId),
    );
    const shown = new Set(issues.map((i) => i.header.id));
    const plans = workspace.plans.filter((p) =>
      shown.has(p.state.global.issueId),
    );
    return {
      ...workspace,
      projects: [...projects, ...selected.flatMap((s) => s.projects)],
      issues: [...issues, ...selected.flatMap((s) => s.issues)],
      plans: [...plans, ...selected.flatMap((s) => s.plans)],
    };
  }, [workspace, key, registered, visible, slices]);
  return (
    <WorkspaceProvider data={combined as WorkspaceData}>
      {id &&
        visible.map((entry) => (
          <Suspense fallback={null} key={key + entry.driveId}>
            <ProjectLoader workspaceId={id} entry={entry} onLoad={update} />
          </Suspense>
        ))}
      {children}
    </WorkspaceProvider>
  );
}
