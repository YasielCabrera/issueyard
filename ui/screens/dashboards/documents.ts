import { useDriveWrites } from "../../lib/drive-context.js";
// The dashboard documents of a scope (11 "Dashboards page"): listed from the
// workspace drive as saved views are, created born with the dashboard policy,
// and the favorites and last tab kept in the account.
import { markLocalDriveWrite } from "@powerhousedao/reactor-browser";
import { getFullReactorClient, useReactorClient } from "../../lib/reactor.js";
import type { PHDocument } from "document-model";
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { DashboardV1 } from "../../../document-models/index.js";
import { dashboardPolicy } from "../../../document-models/dashboard/policy.js";
import {
  usePreferenceQueue,
  usePreferenceState,
  useSetPreference,
} from "../../lib/account.js";
import {
  filesOfType,
  notifyDriveChanged,
  useDocuments,
  type WorkspaceState,
} from "../../lib/workspace.js";
import { useWorkspaceFiles } from "../../lib/workspace-shell.js";
import { reactorWriter } from "../issue/writer.js";
import type { Widget } from "./overview.js";

export const DASHBOARD_TYPE = "issueyard/dashboard";

export type DashboardScopeRef =
  | { kind: "WORKSPACE" }
  | { kind: "PROJECT"; projectId: string };

export type DashboardDoc = {
  id: string;
  name: string;
  icon: string | null;
  scope: { kind: "WORKSPACE" | "PROJECT"; projectId: string | null };
  position: number;
  layoutRevision: number;
  widgets: Widget[];
};

type DashboardState = {
  name?: string;
  icon?: string | null;
  scope?: { kind: "WORKSPACE" | "PROJECT"; projectId?: string | null };
  position?: number;
  layoutRevision?: number;
  widgets?: Widget[];
};

/** A dashboard document read for the page; undefined until it is initialized. */
export function dashboardOf(doc: PHDocument): DashboardDoc | undefined {
  const state = (doc.state as unknown as { global?: DashboardState }).global;
  if (!state?.name || !state.scope) return undefined;
  return {
    id: doc.header.id,
    name: state.name,
    icon: state.icon ?? null,
    scope: { kind: state.scope.kind, projectId: state.scope.projectId ?? null },
    position: state.position ?? 0,
    layoutRevision: state.layoutRevision ?? 0,
    widgets: (state.widgets ?? []).map((widget) => ({
      ...widget,
      title: widget.title ?? null,
    })),
  };
}

const DocumentsContext = createContext<PHDocument[] | null>(null);

/** Dashboard documents for tests, which render screens without the shell. */
export function DashboardDocumentsProvider(props: {
  documents: PHDocument[];
  children: ReactNode;
}) {
  return createElement(
    DocumentsContext.Provider,
    { value: props.documents },
    props.children,
  );
}

/** Every dashboard of the open workspace's drive, whatever its scope. */
export function useAllDashboards(): DashboardDoc[] {
  const provided = useContext(DocumentsContext);
  const files = useWorkspaceFiles();
  const ids = useMemo(
    () => filesOfType(files ?? [], DASHBOARD_TYPE).map((node) => node.id),
    [files],
  );
  const loaded = useDocuments(provided ? null : ids);
  return useMemo(
    () =>
      (provided ?? loaded)
        .map(dashboardOf)
        .filter((dashboard): dashboard is DashboardDoc => !!dashboard),
    [provided, loaded],
  );
}

/** The dashboards of a scope in tab order: `position`, then name. */
export function useScopeDashboards(scope: DashboardScopeRef): DashboardDoc[] {
  const provided = useContext(DocumentsContext);
  const files = useWorkspaceFiles();
  const ids = useMemo(
    () => filesOfType(files ?? [], DASHBOARD_TYPE).map((node) => node.id),
    [files],
  );
  const loaded = useDocuments(provided ? null : ids);
  const projectId = scope.kind === "PROJECT" ? scope.projectId : null;
  return useMemo(
    () =>
      (provided ?? loaded)
        .map(dashboardOf)
        .filter((dashboard): dashboard is DashboardDoc => !!dashboard)
        .filter((dashboard) =>
          projectId
            ? dashboard.scope.kind === "PROJECT" &&
              dashboard.scope.projectId === projectId
            : dashboard.scope.kind === "WORKSPACE",
        )
        .sort(
          (a, b) => a.position - b.position || a.name.localeCompare(b.name),
        ),
    [provided, loaded, projectId],
  );
}

export interface DashboardWriter {
  /** Stores a new dashboard in the drive, born with the dashboard policy, and initializes it. */
  create(input: {
    driveId: string;
    workspace: WorkspaceState;
    name: string;
    icon: string | null;
    scope: DashboardScopeRef;
    position: number;
    widgets: Widget[];
  }): Promise<string>;
  /** Applies `actions`; rejects with the error of the one that did not apply. */
  execute(documentId: string, actions: unknown[]): Promise<void>;
}

type Client = NonNullable<ReturnType<typeof getFullReactorClient>>;

export function dashboardWriter(client: Client): DashboardWriter {
  const writer = reactorWriter(client);
  return {
    async create(input) {
      const draft = await client.read.newDocument(DASHBOARD_TYPE);
      (draft.state as { auth?: unknown }).auth = dashboardPolicy(
        input.workspace.rosters,
        input.workspace.switchboard.address ?? "",
      );
      draft.header.name = input.name;
      markLocalDriveWrite(input.driveId);
      const added = await client.write.drives.addFile(input.driveId, draft);
      await added.readable;
      await writer.execute(added.documentId, [
        DashboardV1.actions.initDashboard({
          name: input.name,
          icon: input.icon,
          scope:
            input.scope.kind === "WORKSPACE"
              ? { kind: "WORKSPACE" }
              : { kind: "PROJECT", projectId: input.scope.projectId },
          position: input.position,
          widgets: input.widgets,
          at: new Date().toISOString(),
        }),
      ]);
      notifyDriveChanged(input.driveId);
      return added.documentId;
    },
    execute: (documentId, actions) =>
      writer.execute(documentId, actions as never),
  };
}

const WriterContext = createContext<DashboardWriter | null>(null);

export function DashboardWriterProvider(props: {
  writer: DashboardWriter;
  children: ReactNode;
}) {
  return createElement(
    WriterContext.Provider,
    { value: props.writer },
    props.children,
  );
}

/** The writer, or undefined until Connect has a reactor client. */
export function useDashboardWriter(): DashboardWriter | undefined {
  const provided = useContext(WriterContext);
  const ready = useReactorClient() !== undefined;
  const drive = useDriveWrites();
  return useMemo(() => {
    if (provided) return provided;
    const client = ready ? getFullReactorClient(drive) : undefined;
    return client ? dashboardWriter(client) : undefined;
  }, [provided, ready, drive]);
}

export type DashboardFavorite = {
  id: string;
  kind: "view" | "dashboard" | "initiative";
  position: number;
};

/** The favorite dashboards of a workspace and a setter (06 "Favorites", 09). */
export function useDashboardFavorites(workspaceId: string | undefined) {
  const account = usePreferenceState();
  const write = useSetPreference();
  const preferences = account.status === "ready" ? account.preferences : null;
  const stored = useMemo(
    () =>
      workspaceId
        ? ((
            preferences?.favorites as
              | Record<string, DashboardFavorite[]>
              | undefined
          )?.[workspaceId] ?? [])
        : [],
    [preferences, workspaceId],
  );
  const set = useCallback(
    async (id: string, on: boolean) => {
      if (!workspaceId) return;
      const position =
        stored.reduce((max, entry) => Math.max(max, entry.position), 0) + 1;
      await write({
        key: "favorites",
        scope: workspaceId,
        itemId: id,
        value: on ? { id, kind: "dashboard", position } : null,
      });
    },
    [workspaceId, stored, write],
  );
  return { favorites: stored.filter((f) => f.kind === "dashboard"), set };
}

/** The dashboard last viewed in a scope, and a setter that writes at most once a minute. */
export function useLastDashboard(scopeId: string | undefined) {
  const account = usePreferenceState();
  const write = useSetPreference();
  const last =
    account.status === "ready" && scopeId
      ? (
          account.preferences["dashboards.lastTab"] as
            | Record<string, string>
            | undefined
        )?.[scopeId]
      : undefined;
  const queue = usePreferenceQueue();
  const remember = useCallback(
    (id: string) => {
      if (!scopeId) return;
      queue(`dashboards.lastTab:${scopeId}`, () =>
        write({ key: "dashboards.lastTab", scope: scopeId, value: id }),
      );
    },
    [scopeId, write, queue],
  );
  return { last, remember };
}
