// The ticket list screens of 06 "Where tickets are listed": a project's list
// (the All tab), All tickets and My tickets, each with its saved views.
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  useLastProject,
  useRecordRecentProject,
  useRememberProject,
} from "../../lib/account.js";
import { useWorkspaceStatus } from "../../lib/workspace-shell.js";
import { ContentSkeleton } from "../../shell/content-skeleton.js";
import { ScreenPlaceholder } from "../../shell/screen-placeholder.js";
import type { MessageKey } from "../../strings/index.js";
import { NotFound } from "../../shell/not-found.js";
import { t } from "../../strings/index.js";
import { FirstProject } from "../project/workspace-home.js";
import { useViewsWorkspace } from "./data/use-workspace.js";
import {
  EMPTY_FILTER_SET,
  newConditionId,
  type FilterSet,
} from "./model/filters.js";
import { fixedBase } from "./model/view-state.js";
import { ViewScreen, type FixedView } from "./view-screen.js";

/**
 * A screen of the open workspace. The `$workspace` route shows these only
 * once the workspace has loaded; the skeleton covers a test or a render
 * before that.
 */
/**
 * The screen once the workspace has loaded. A drive with no workspace
 * document, such as a standalone Connect's own drive, keeps the screen's
 * placeholder instead of waiting forever.
 */
function InWorkspace(props: { screen: MessageKey; children: React.ReactNode }) {
  const data = useViewsWorkspace();
  const status = useWorkspaceStatus();
  if (status === "missing") return <ScreenPlaceholder screen={props.screen} />;
  if (!data) return <ContentSkeleton />;
  return <>{props.children}</>;
}

function oneCondition(
  field: "assignee" | "creator" | "agent",
  value: string,
): FilterSet {
  return {
    ...EMPTY_FILTER_SET,
    conditions: [{ id: newConditionId(), field, op: "is", values: [value] }],
  };
}

export function ProjectScreen(props: { projectKey: string; viewId?: string }) {
  return (
    <InWorkspace screen="screen.workspace">
      <ProjectViews {...props} />
    </InWorkspace>
  );
}

function ProjectViews(props: { projectKey: string; viewId?: string }) {
  const data = useViewsWorkspace()!;
  const navigate = useNavigate();
  const project = data.projects.find(
    (p) => p.key.toLowerCase() === props.projectKey.toLowerCase(),
  );
  const rememberProject = useRememberProject(data.workspaceId);
  const recordRecent = useRecordRecentProject(data.workspaceId);
  const projectId = project?.id;
  useEffect(() => {
    if (!projectId) return;
    rememberProject(projectId);
    recordRecent(projectId);
  }, [projectId, rememberProject, recordRecent]);
  const fixed = useMemo<FixedView[]>(
    () => [
      {
        id: "all",
        label: t("views.tabs.all"),
        base: fixedBase("board"),
        fixedFilters: [],
      },
    ],
    [],
  );
  const scope = useMemo(
    () =>
      project ? { kind: "project" as const, projectId: project.id } : null,
    [project],
  );
  if (!project || !scope) return <NotFound />;
  return (
    <ViewScreen
      key={project.id}
      scope={scope}
      tabScope={scope}
      fixed={fixed}
      activeFixed="all"
      onSelectFixed={() =>
        void navigate({
          to: "/$workspace/$projectKey",
          params: { workspace: data.slug, projectKey: project.key },
        })
      }
      savedViewId={props.viewId ?? null}
      onOpenView={(viewId) =>
        void navigate({
          to: "/$workspace/$projectKey/view/$viewId",
          params: { workspace: data.slug, projectKey: project.key, viewId },
        })
      }
    />
  );
}

export function AllTicketsScreen(props: { viewId?: string }) {
  return (
    <InWorkspace screen="screen.allTickets">
      <AllTickets {...props} />
    </InWorkspace>
  );
}

const WORKSPACE_SCOPE = { kind: "workspace" } as const;

function AllTickets(props: { viewId?: string }) {
  const data = useViewsWorkspace()!;
  const navigate = useNavigate();
  const fixed = useMemo<FixedView[]>(
    () => [
      {
        id: "all",
        label: t("views.tabs.allTickets"),
        base: fixedBase("board"),
        fixedFilters: [],
      },
    ],
    [],
  );
  return (
    <ViewScreen
      scope={WORKSPACE_SCOPE}
      tabScope={WORKSPACE_SCOPE}
      fixed={fixed}
      activeFixed="all"
      onSelectFixed={() =>
        void navigate({
          to: "/$workspace/all",
          params: { workspace: data.slug },
        })
      }
      savedViewId={props.viewId ?? null}
      onOpenView={(viewId) =>
        void navigate({
          to: "/$workspace/all/view/$viewId",
          params: { workspace: data.slug, viewId },
        })
      }
    />
  );
}

export function MyTicketsScreen() {
  return (
    <InWorkspace screen="screen.myTickets">
      <MyTickets />
    </InWorkspace>
  );
}

const MY_TAB = "ticket-landia:my-tickets-tab";

/** The My tickets tabs and their fixed filters (06 "Where tickets are listed"). */
export function myTicketsTabs(): FixedView[] {
  return [
    {
      id: "assigned",
      label: t("views.tabs.assigned"),
      base: fixedBase("myTickets"),
      fixedFilters: [oneCondition("assignee", "me")],
      myTickets: true,
      empty: "assigned",
    },
    {
      id: "created",
      label: t("views.tabs.created"),
      base: fixedBase("myTickets"),
      fixedFilters: [oneCondition("creator", "me")],
      myTickets: true,
      empty: "created",
    },
    {
      id: "agent",
      label: t("views.tabs.agent"),
      base: fixedBase("myTickets"),
      fixedFilters: [oneCondition("agent", "mine")],
      myTickets: true,
      empty: "agent",
    },
  ];
}

function MyTickets() {
  const data = useViewsWorkspace()!;
  const navigate = useNavigate();
  const [tab, setTab] = useState(() => {
    try {
      return localStorage.getItem(MY_TAB) ?? "assigned";
    } catch {
      return "assigned";
    }
  });
  const fixed = useMemo(() => myTicketsTabs(), []);

  return (
    <ViewScreen
      scope={WORKSPACE_SCOPE}
      tabScope={WORKSPACE_SCOPE}
      fixed={fixed}
      activeFixed={tab}
      onSelectFixed={(id) => {
        setTab(id);
        try {
          localStorage.setItem(MY_TAB, id);
        } catch {
          // Per-device convenience only.
        }
      }}
      savedViewId={null}
      savedTabs={false}
      onOpenView={(viewId) =>
        void navigate({
          to: "/$workspace/all/view/$viewId",
          params: { workspace: data.slug, viewId },
        })
      }
    />
  );
}

/**
 * `/$workspace` itself (12 §6): the account's last project board, else My
 * tickets. A workspace with no project yet shows "Create your first project"
 * (12 §4.2).
 */
export function WorkspaceHome() {
  const data = useViewsWorkspace();
  const navigate = useNavigate();
  const last = useLastProject(data?.workspaceId);
  const open = data?.projects.filter((p) => !p.archived) ?? [];
  const empty = !!data && open.length === 0;
  useEffect(() => {
    if (!data || empty || last === undefined) return;
    const project = data.projects.find((p) => p.id === last && !p.archived);
    // Keep the query, so a new-ticket dialog open on this page survives the
    // redirect that follows the first project.
    const search = (prev: { [key: string]: string | undefined }) => prev;
    if (project)
      void navigate({
        to: "/$workspace/$projectKey",
        params: { workspace: data.slug, projectKey: project.key },
        search,
        replace: true,
      });
    else
      void navigate({
        to: "/$workspace/my",
        params: { workspace: data.slug },
        search,
        replace: true,
      });
  }, [data, empty, last, navigate]);
  if (empty) return <FirstProject />;
  return <ContentSkeleton />;
}
