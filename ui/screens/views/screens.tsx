// The ticket list screens of 06 "Where tickets are listed": a project's list
// (the All tab), All tickets and My tickets, each with its saved views.
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useWorkspace, useWorkspaceLoading } from "../../lib/workspace-root.js";
import { ContentSkeleton } from "../../shell/content-skeleton.js";
import { NotFound } from "../../shell/not-found.js";
import { ScreenPlaceholder } from "../../shell/screen-placeholder.js";
import type { MessageKey } from "../../strings/index.js";
import { t } from "../../strings/index.js";
import {
  EMPTY_FILTER_SET,
  newConditionId,
  type FilterSet,
} from "./model/filters.js";
import { fixedBase } from "./model/view-state.js";
import { ViewScreen, type FixedView } from "./view-screen.js";

const LAST_PROJECT = "ticket-landia:last-project";

/** Remembers the project last opened on this device, for `/$workspace` (12 §6). */
export function rememberProject(workspaceSlug: string, key: string) {
  try {
    localStorage.setItem(`${LAST_PROJECT}:${workspaceSlug}`, key);
  } catch {
    // Storage may be off; the workspace then opens on My tickets.
  }
}
export function lastProject(workspaceSlug: string): string | null {
  try {
    return localStorage.getItem(`${LAST_PROJECT}:${workspaceSlug}`);
  } catch {
    return null;
  }
}

/** A screen of the open workspace, or `fallback` on a drive without one (the M0 stub). */
function InWorkspace(props: {
  fallback: MessageKey;
  children: React.ReactNode;
}) {
  const data = useWorkspace();
  const loading = useWorkspaceLoading();
  if (data) return <>{props.children}</>;
  if (loading) return <ContentSkeleton />;
  return <ScreenPlaceholder screen={props.fallback} />;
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
    <InWorkspace fallback="screen.project">
      <ProjectViews {...props} />
    </InWorkspace>
  );
}

function ProjectViews(props: { projectKey: string; viewId?: string }) {
  const data = useWorkspace()!;
  const navigate = useNavigate();
  const project = data.projects.find(
    (p) => p.key.toLowerCase() === props.projectKey.toLowerCase(),
  );
  useEffect(() => {
    if (project) rememberProject(data.slug, project.key);
  }, [data.slug, project]);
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
    <InWorkspace fallback="screen.allTickets">
      <AllTickets {...props} />
    </InWorkspace>
  );
}

const WORKSPACE_SCOPE = { kind: "workspace" } as const;

function AllTickets(props: { viewId?: string }) {
  const data = useWorkspace()!;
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
    <InWorkspace fallback="screen.myTickets">
      <MyTickets />
    </InWorkspace>
  );
}

const MY_TAB = "ticket-landia:my-tickets-tab";

function MyTickets() {
  const data = useWorkspace()!;
  const navigate = useNavigate();
  const [tab, setTab] = useState(() => {
    try {
      return localStorage.getItem(MY_TAB) ?? "assigned";
    } catch {
      return "assigned";
    }
  });
  const fixed = useMemo<FixedView[]>(
    () => [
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
    ],
    [],
  );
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

/** `/$workspace` itself: the last project's list, else My tickets (12 §6). */
export function WorkspaceHome() {
  const data = useWorkspace();
  const loading = useWorkspaceLoading();
  const navigate = useNavigate();
  useEffect(() => {
    if (!data) return;
    const key = lastProject(data.slug);
    const project = data.projects.find((p) => p.key === key && !p.archived);
    if (project)
      void navigate({
        to: "/$workspace/$projectKey",
        params: { workspace: data.slug, projectKey: project.key },
        replace: true,
      });
    else
      void navigate({
        to: "/$workspace/my",
        params: { workspace: data.slug },
        replace: true,
      });
  }, [data, navigate]);
  if (data || loading) return <ContentSkeleton />;
  return <ScreenPlaceholder screen="screen.workspace" />;
}
