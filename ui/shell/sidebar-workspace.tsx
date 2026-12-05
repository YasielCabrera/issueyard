// The sidebar of an open workspace (12 §4.1): the main items, favorite
// workspace views, and the projects with their Board, favorite views,
// Dashboards, Cycles and Initiatives. Projects the account hid are left out and starred ones come first;
// each row's ⋯ menu stars, hides or opens the project's settings. Which
// projects are expanded is kept per device.
import { Link, useLocation } from "@tanstack/react-router";
import {
  ChevronRight,
  Ellipsis,
  Gauge,
  Inbox,
  ListTodo,
  Plus,
  RefreshCw,
  Rows3,
  Settings,
  Target,
} from "lucide-react";
import { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "../components/ui/sidebar.js";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../components/ui/tooltip.js";
import { useProjectListEditor } from "../lib/account.js";
import { paths, useGo } from "../lib/links.js";
import { atLeast } from "../lib/workspace.js";
import { InboxCountBadge } from "../screens/inbox/sidebar-badge.js";
import { useCreateProject } from "../screens/project/create-project-host.js";
import { useViewsWorkspace } from "../screens/views/data/use-workspace.js";
import { t } from "../strings/index.js";
import { SidebarFavorites } from "./sidebar-favorites.js";

const EXPANDED = "ticket-landia:expanded-projects";

function useExpanded() {
  const [expanded, setExpanded] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(EXPANDED) ?? "[]") as string[];
    } catch {
      return [];
    }
  });
  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = current.includes(id)
        ? current.filter((x) => x !== id)
        : [...current, id];
      try {
        localStorage.setItem(EXPANDED, JSON.stringify(next));
      } catch {
        // Per-device convenience only.
      }
      return next;
    });
  return { expanded, toggle };
}

export function WorkspaceNav() {
  const data = useViewsWorkspace()!;
  const { pathname } = useLocation();
  const { expanded, toggle } = useExpanded();
  const at = (path: string) => pathname.toLowerCase() === path.toLowerCase();
  const ws = { workspace: data.slug };
  const lists = useProjectListEditor(data.workspaceId);
  const go = useGo();
  const createProject = useCreateProject();
  const { state, isMobile } = useSidebar();
  const rail = state === "collapsed" && !isMobile;
  const canCreate = atLeast(data.role, "admin");
  const noProject = !data.projects.some((project) => !project.archived);
  const starredAt = (id: string) => {
    const index = lists.starred.indexOf(id);
    return index === -1 ? Infinity : index;
  };
  const projects = data.projects
    .filter((p) => !p.archived && !lists.hidden.has(p.id))
    .sort(
      (a, b) =>
        starredAt(a.id) - starredAt(b.id) || a.name.localeCompare(b.name),
    );
  const initiativesOn = projects.some((p) => p.features.initiatives);
  return (
    <>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={at(`/${data.slug}/inbox`)}>
              <Link to="/$workspace/inbox" params={ws}>
                <Inbox />
                <span>{t("sidebar.nav.inbox")}</span>
                <InboxCountBadge workspaceId={data.workspaceId} />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={at(`/${data.slug}/my`)}>
              <Link to="/$workspace/my" params={ws}>
                <ListTodo />
                <span>{t("sidebar.nav.myTickets")}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={at(`/${data.slug}/all`)}>
              <Link to="/$workspace/all" params={ws}>
                <Rows3 />
                <span>{t("sidebar.nav.allTickets")}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarFavorites scope={{ kind: "WORKSPACE" }} slug={data.slug} />
          <SidebarMenuItem>
            <SidebarMenuButton asChild>
              <Link to="/$workspace/dashboards" params={ws}>
                <Gauge />
                <span>{t("sidebar.nav.dashboards")}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {initiativesOn && (
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                isActive={pathname.startsWith(`/${data.slug}/initiatives`)}
              >
                <Link to="/$workspace/initiatives" params={ws}>
                  <Target />
                  <span>{t("sidebar.nav.initiatives")}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>{t("sidebar.projects")}</SidebarGroupLabel>
        {!rail && canCreate && (
          <Tooltip>
            <TooltipTrigger asChild>
              <SidebarGroupAction
                type="button"
                className="top-2 size-8"
                aria-label={t("project.create.open")}
                onClick={() =>
                  createProject({
                    workspaceId: data.workspaceId,
                    slug: data.slug,
                  })
                }
              >
                <Plus />
              </SidebarGroupAction>
            </TooltipTrigger>
            <TooltipContent side="right">
              {t("project.create.open")}
            </TooltipContent>
          </Tooltip>
        )}
        {!rail && noProject && (
          <p className="px-2 text-xs text-muted-foreground">
            {t("sidebar.noProjects")}
          </p>
        )}
        <SidebarMenu aria-label={t("sidebar.projects")}>
          {projects.map((project) => {
            const open = expanded.includes(project.id);
            const params = { ...ws, projectKey: project.key };
            return (
              <SidebarMenuItem key={project.id}>
                <SidebarMenuButton
                  asChild
                  isActive={at(`/${data.slug}/${project.key}`)}
                >
                  <Link to="/$workspace/$projectKey" params={params}>
                    <span
                      aria-hidden
                      className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-muted font-mono text-[10px] font-semibold uppercase"
                    >
                      {project.key.slice(0, 3)}
                    </span>
                    <span className="truncate">{project.name}</span>
                  </Link>
                </SidebarMenuButton>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <SidebarMenuAction
                      showOnHover
                      className="right-7"
                      aria-label={t("sidebar.projectMenu", {
                        name: project.name,
                      })}
                    >
                      <Ellipsis />
                    </SidebarMenuAction>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="right" align="start">
                    <DropdownMenuItem
                      onSelect={() =>
                        void lists.star(
                          project.id,
                          !lists.starred.includes(project.id),
                        )
                      }
                    >
                      {lists.starred.includes(project.id)
                        ? t("sidebar.unstarProject")
                        : t("sidebar.starProject")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => void lists.hide(project.id, true)}
                    >
                      {t("sidebar.hideProject")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        go(paths.projectSettings(data.slug, project.key))
                      }
                    >
                      {t("sidebar.projectSettings")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <SidebarMenuAction
                  aria-label={t("sidebar.expandProject", {
                    name: project.name,
                  })}
                  aria-expanded={open}
                  onClick={() => toggle(project.id)}
                >
                  <ChevronRight className={open ? "rotate-90" : undefined} />
                </SidebarMenuAction>
                {open && (
                  <SidebarMenuSub>
                    <SidebarMenuSubItem>
                      <SidebarMenuSubButton
                        asChild
                        isActive={at(`/${data.slug}/${project.key}`)}
                      >
                        <Link to="/$workspace/$projectKey" params={params}>
                          {t("sidebar.board")}
                        </Link>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                    <SidebarFavorites
                      scope={{
                        kind: "PROJECT",
                        projectId: project.id,
                        projectKey: project.key,
                      }}
                      slug={data.slug}
                    />
                    <SidebarMenuSubItem>
                      <SidebarMenuSubButton asChild>
                        <Link
                          to="/$workspace/$projectKey/dashboards"
                          params={params}
                        >
                          <Gauge />
                          {t("sidebar.dashboards")}
                        </Link>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                    {project.features.cycles && (
                      <SidebarMenuSubItem>
                        <SidebarMenuSubButton asChild>
                          <Link
                            to="/$workspace/$projectKey/cycles"
                            params={params}
                          >
                            <RefreshCw />
                            {t("sidebar.cycles")}
                          </Link>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    )}
                    {project.features.initiatives && (
                      <SidebarMenuSubItem>
                        <SidebarMenuSubButton asChild>
                          <Link
                            to="/$workspace/$projectKey/initiatives"
                            params={params}
                          >
                            <Target />
                            {t("sidebar.initiatives")}
                          </Link>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    )}
                  </SidebarMenuSub>
                )}
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild>
              <Link to="/$workspace/settings" params={ws}>
                <Settings />
                <span>{t("sidebar.settings")}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
    </>
  );
}
