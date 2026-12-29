import { useDriveSession } from "../lib/drive-context.js";
import { driveText } from "../strings/drive.js";
import { userKey } from "../lib/browser-profile.js";
// The sidebar of an open workspace (12 §4.1): the main items, favorite
// workspace views, and the projects with their Board, favorite views,
// Dashboards, Cycles and Initiatives. Projects the account hid are left out.
// The rest show in the order the account saved (`projectOrder`), which a
// drag of a row changes; projects missing from it follow, starred first, then
// by name. Each row's ⋯ menu stars, hides or opens the project's settings.
// Which projects are expanded is kept per device.
import {
  closestCenter,
  type CollisionDetection,
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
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
import { cn } from "../lib/utils.js";
import { atLeast } from "../lib/workspace.js";
import { InboxCountBadge } from "../screens/inbox/sidebar-badge.js";
import { useCreateProject } from "../screens/project/create-project-host.js";
import { useViewsWorkspace } from "../screens/views/data/use-workspace.js";
import type { ProjectInfo } from "../screens/views/model/workspace.js";
import { Tile } from "../components/tile.js";
import { t } from "../strings/index.js";
import { SidebarFavorites } from "./sidebar-favorites.js";

const EXPANDED = "issueyard:expanded-projects";

function useExpanded() {
  const [expanded, setExpanded] = useState<string[]>(() => {
    try {
      return JSON.parse(
        localStorage.getItem(userKey(EXPANDED)) ?? "[]",
      ) as string[];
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
        localStorage.setItem(userKey(EXPANDED), JSON.stringify(next));
      } catch {
        // Per-device convenience only.
      }
      return next;
    });
  return { expanded, toggle };
}

type Edge = "top" | "bottom";

/** `ids` with `from` moved to where `to` is, or null when nothing moves. */
function moved(ids: string[], from: string, to: string): string[] | null {
  const at = ids.indexOf(to);
  if (from === to || at === -1 || !ids.includes(from)) return null;
  const next = ids.filter((id) => id !== from);
  next.splice(at, 0, from);
  return next;
}

// The row under the pointer, or the nearest one when the pointer is in a gap
// or past either end of the list.
const collision: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  return within.length ? within : closestCenter(args);
};

// dnd-kit stops the click that ends a drag from reaching React, but not the
// browser's own navigation when it lands on the link it started on.
const preventClick = (event: MouseEvent) => event.preventDefault();

export function WorkspaceNav() {
  const data = useViewsWorkspace()!;
  const { pathname } = useLocation();
  const { expanded, toggle } = useExpanded();
  const at = (path: string) => pathname.toLowerCase() === path.toLowerCase();
  const ws = { workspace: data.slug };
  const lists = useProjectListEditor(data.workspaceId);
  const createProject = useCreateProject();
  const { state, isMobile } = useSidebar();
  const rail = state === "collapsed" && !isMobile;
  const canCreate = atLeast(data.role, "admin");
  const drive = useDriveSession();
  const offline = !!drive && !drive.api;
  const noProject = !data.projects.some((project) => !project.archived);
  const draggable = !rail && !isMobile;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const [moving, setMoving] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const indexIn = (list: string[], id: string) => {
    const index = list.indexOf(id);
    return index === -1 ? Infinity : index;
  };
  const projects = data.projects
    .filter((p) => !p.archived && !lists.hidden.has(p.id))
    .sort(
      (a, b) =>
        indexIn(lists.order, a.id) - indexIn(lists.order, b.id) ||
        indexIn(lists.starred, a.id) - indexIn(lists.starred, b.id) ||
        a.name.localeCompare(b.name),
    );
  const ids = projects.map((p) => p.id);
  const movingProject = projects.find((p) => p.id === moving);
  const edgeOf = (id: string): Edge | undefined =>
    moving && over === id && moved(ids, moving, id)
      ? ids.indexOf(moving) < ids.indexOf(id)
        ? "bottom"
        : "top"
      : undefined;
  const endDrag = () => {
    setMoving(null);
    setOver(null);
    setTimeout(
      () => window.removeEventListener("click", preventClick, true),
      50,
    );
  };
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
                <span>{t("sidebar.nav.myIssues")}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={at(`/${data.slug}/all`)}>
              <Link to="/$workspace/all" params={ws}>
                <Rows3 />
                <span>{t("sidebar.nav.allIssues")}</span>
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
                aria-disabled={offline || undefined}
                onClick={() => {
                  if (!offline)
                    createProject({
                      workspaceId: data.workspaceId,
                      slug: data.slug,
                    });
                }}
              >
                <Plus />
              </SidebarGroupAction>
            </TooltipTrigger>
            <TooltipContent side="right">
              {offline
                ? driveText("drive.project.offline")
                : t("project.create.open")}
            </TooltipContent>
          </Tooltip>
        )}
        {!rail && noProject && (
          <p className="px-2 text-xs text-muted-foreground">
            {t("sidebar.noProjects")}
          </p>
        )}
        <DndContext
          sensors={draggable ? sensors : []}
          collisionDetection={collision}
          onDragStart={(event) => {
            window.addEventListener("click", preventClick, true);
            setMoving(String(event.active.id));
          }}
          onDragOver={(event) =>
            setOver(event.over ? String(event.over.id) : null)
          }
          onDragEnd={(event) => {
            const next =
              event.over &&
              moved(ids, String(event.active.id), String(event.over.id));
            endDrag();
            if (next) void lists.reorder(next);
          }}
          onDragCancel={endDrag}
        >
          <SidebarMenu aria-label={t("sidebar.projects")}>
            {projects.map((project) => (
              <ProjectRow
                key={project.id}
                project={project}
                slug={data.slug}
                active={at(`/${data.slug}/${project.key}`)}
                open={expanded.includes(project.id)}
                onToggle={() => toggle(project.id)}
                starred={lists.starred.includes(project.id)}
                onStar={(on) => void lists.star(project.id, on)}
                onHide={() => void lists.hide(project.id, true)}
                draggable={draggable}
                edge={edgeOf(project.id)}
              />
            ))}
          </SidebarMenu>
          <DragOverlay dropAnimation={null}>
            {movingProject && (
              <div className="flex h-8 cursor-grabbing items-center gap-2 rounded-md bg-sidebar-accent px-2 text-sm text-sidebar-accent-foreground shadow-lg ring-1 ring-sidebar-border">
                <ProjectTile project={movingProject} />
                <span className="truncate">{movingProject.name}</span>
              </div>
            )}
          </DragOverlay>
        </DndContext>
      </SidebarGroup>
    </>
  );
}

function ProjectTile(props: { project: ProjectInfo }) {
  const { project } = props;
  return (
    <Tile
      icon={project.icon}
      color={project.color}
      fallback={project.key.slice(0, 3)}
      className="size-5 rounded-sm bg-muted font-mono text-[10px] font-semibold uppercase"
    />
  );
}

/**
 * One project and, when expanded, its children. The row's link is the drag
 * handle and the whole item the drop target, so an expanded project moves
 * as one; `edge` draws the line where a dragged project would land.
 */
function ProjectRow(props: {
  project: ProjectInfo;
  slug: string;
  active: boolean;
  open: boolean;
  onToggle: () => void;
  starred: boolean;
  onStar: (on: boolean) => void;
  onHide: () => void;
  draggable: boolean;
  edge?: Edge;
}) {
  const { project, slug, open } = props;
  const go = useGo();
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: project.id,
    disabled: !props.draggable,
  });
  const { setNodeRef: setDropRef } = useDroppable({
    id: project.id,
    disabled: !props.draggable,
  });
  const params = { workspace: slug, projectKey: project.key };
  return (
    <SidebarMenuItem
      ref={setDropRef}
      className={cn(isDragging && "opacity-40")}
    >
      {props.edge && (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-sidebar-ring",
            props.edge === "top" ? "-top-[3px]" : "-bottom-[3px]",
          )}
        />
      )}
      <SidebarMenuButton
        asChild
        isActive={props.active}
        ref={setNodeRef}
        {...listeners}
      >
        <Link to="/$workspace/$projectKey" params={params}>
          <ProjectTile project={project} />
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
          <DropdownMenuItem onSelect={() => props.onStar(!props.starred)}>
            {props.starred
              ? t("sidebar.unstarProject")
              : t("sidebar.starProject")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={props.onHide}>
            {t("sidebar.hideProject")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => go(paths.projectSettings(slug, project.key))}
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
        onClick={props.onToggle}
      >
        <ChevronRight className={open ? "rotate-90" : undefined} />
      </SidebarMenuAction>
      {open && (
        <SidebarMenuSub>
          <SidebarMenuSubItem>
            <SidebarMenuSubButton asChild isActive={props.active}>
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
            slug={slug}
          />
          <SidebarMenuSubItem>
            <SidebarMenuSubButton asChild>
              <Link to="/$workspace/$projectKey/dashboards" params={params}>
                <Gauge />
                {t("sidebar.dashboards")}
              </Link>
            </SidebarMenuSubButton>
          </SidebarMenuSubItem>
          {project.features.cycles && (
            <SidebarMenuSubItem>
              <SidebarMenuSubButton asChild>
                <Link to="/$workspace/$projectKey/cycles" params={params}>
                  <RefreshCw />
                  {t("sidebar.cycles")}
                </Link>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          )}
          {project.features.initiatives && (
            <SidebarMenuSubItem>
              <SidebarMenuSubButton asChild>
                <Link to="/$workspace/$projectKey/initiatives" params={params}>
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
}
