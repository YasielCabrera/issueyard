// The workspace switcher in the sidebar's header (12 §4.1). The left column
// lists the account's workspaces from its registry (the account document's
// memberships), each with the role its rosters give the user when this
// Connect has attached it; the right column lists the projects of the
// highlighted workspace, grouped Starred, Recently opened, All and Hidden
// from the account's preferences. No row shows when anything was last
// active: the index has no such column.
import { driveIcon } from "../../document-models/shared/drive-icon.js";
import { useDriveSession } from "../lib/drive-context.js";
import { useDocumentsByIds, useDrives } from "@powerhousedao/reactor-browser";
import {
  ArrowDownAZ,
  ChevronDown,
  Eye,
  EyeOff,
  Link2,
  Plus,
  Settings,
  Star,
} from "lucide-react";
import { Suspense, useMemo, useState, type ReactNode } from "react";
import { Button } from "../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../components/ui/dialog.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import { Input } from "../components/ui/input.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover.js";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../components/ui/sidebar.js";
import {
  useAccount,
  useProjectListEditor,
  useProjectLists,
  useRecordRecentProject,
  type AccountMembership,
} from "../lib/account.js";
import { AppLink, paths, rememberWorkspace, useGo } from "../lib/links.js";
import { cn } from "../lib/utils.js";
import { useServiceOrigin, useIndexApi } from "../lib/use-index-api.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import {
  atLeast,
  useWorkspaceSummary,
  type ProjectDocument,
  type Role,
} from "../lib/workspace.js";
import { organizationPath } from "../lib/organization-route.js";
import { beginWorkspaceAttach } from "../lib/workspace-attach.js";
import {
  attachRemoteDrive,
  CreateWorkspaceForm,
} from "../screens/onboarding/account-step.js";
import { UnreadMark } from "../screens/inbox/unread-mark.js";
import { useCreateProject } from "../screens/project/create-project-host.js";
import { Tile, WorkspaceTile } from "../components/tile.js";
import { t, type MessageKey } from "../strings/index.js";

const ROLE_LABEL: Record<Role, MessageKey> = {
  owner: "role.owner",
  admin: "role.admin",
  member: "role.member",
  guest: "role.guest",
};

/** The sidebar header's row and the switcher it opens. */
export function WorkspaceSwitcher() {
  const workspace = useOptionalWorkspace();
  const account = useAccount();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const state = workspace?.workspace.state.global;
  const name = state?.name ?? t("app.name");
  const memberships = account.status === "ready" ? account.memberships : [];
  const usable = memberships.length > 0 || workspace !== null;
  const drive = useDriveSession();
  if (drive)
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton asChild>
            <AppLink
              href={paths.workspace(
                workspace?.slug ?? "~" + drive.owner.driveId,
              )}
              data-testid="drive-organization"
            >
              <WorkspaceTile
                name={name}
                icon={driveIcon(state?.icon)}
                color={state?.color}
              />
              <span className="truncate font-medium">
                {state?.name ?? drive.owner.name}
              </span>
            </AppLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild disabled={!usable}>
            <SidebarMenuButton
              disabled={!usable}
              aria-label={t("switcher.open")}
              data-testid="workspace-switcher"
            >
              <WorkspaceTile
                name={name}
                icon={state?.icon}
                color={state?.color}
              />
              <span className="truncate font-medium">{name}</span>
              <ChevronDown className="ms-auto" />
            </SidebarMenuButton>
          </PopoverTrigger>
          {open && (
            <PopoverContent
              align="start"
              className="w-[min(640px,calc(100vw-2rem))] p-0"
              aria-label={t("sidebar.switcher.label")}
            >
              <SwitcherBody
                memberships={memberships}
                onClose={() => setOpen(false)}
                onCreate={() => {
                  setOpen(false);
                  setCreating(true);
                }}
              />
            </PopoverContent>
          )}
        </Popover>
        <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function SwitcherBody(props: {
  memberships: AccountMembership[];
  onClose: () => void;
  onCreate: () => void;
}) {
  const current = useOptionalWorkspace();
  const drives = useDrives();
  const go = useGo();
  const attached = useMemo(
    () => new Set((drives ?? []).map((d) => d.header.id)),
    [drives],
  );
  // The open workspace may not be in the registry yet (it syncs in from the
  // home a moment after creation), so it is listed from its own document.
  const rows = useMemo(() => {
    const list = [...props.memberships];
    if (current && !list.some((m) => m.driveId === current.driveId))
      list.unshift({
        id: current.driveId,
        workspaceId: current.workspace.header.id,
        driveId: current.driveId,
        ownerUrl: "",
        slug: current.slug,
        name: current.workspace.state.global.name,
        joinedAt: "",
      });
    return list;
  }, [props.memberships, current]);
  const [highlighted, setHighlighted] = useState(
    () =>
      rows.find((m) => m.driveId === current?.driveId)?.driveId ??
      rows[0]?.driveId,
  );
  const shown: AccountMembership | undefined =
    rows.find((m) => m.driveId === highlighted) ?? rows.at(0);

  const routeFor = (m: AccountMembership) =>
    organizationPath(m, rows, drives ?? []);
  const openProject = useCreateProject();
  const openWorkspace = (membership: AccountMembership) => {
    props.onClose();
    if (!attached.has(membership.driveId) && membership.ownerUrl)
      beginWorkspaceAttach(
        {
          driveId: membership.driveId,
          slug: routeFor(membership),
          ownerUrl: membership.ownerUrl,
          name: membership.name,
        },
        attachRemoteDrive,
      );
    rememberWorkspace(routeFor(membership));
    go(paths.workspace(routeFor(membership)));
  };
  const beginProject = (workspaceId: string, slug: string) => {
    props.onClose();
    openProject({ workspaceId, slug });
  };

  return (
    <div className="grid grid-cols-[minmax(0,15rem)_minmax(0,1fr)] max-sm:grid-cols-1">
      <div className="flex flex-col gap-1 border-e p-2 max-sm:border-e-0 max-sm:border-b">
        <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
          {t("switcher.workspaces")}
        </p>
        <ul aria-label={t("switcher.workspaces")} className="flex flex-col">
          {rows.map((membership) => (
            <li key={membership.driveId}>
              <button
                type="button"
                data-workspace-row={membership.slug}
                aria-current={
                  membership.driveId === current?.driveId ? "true" : undefined
                }
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  membership.driveId === shown?.driveId && "bg-accent",
                )}
                onMouseEnter={() => setHighlighted(membership.driveId)}
                onFocus={() => setHighlighted(membership.driveId)}
                onClick={() => openWorkspace(membership)}
              >
                {membership.driveId === current?.driveId ? (
                  <WorkspaceTile
                    name={membership.name}
                    icon={current.workspace.state.global.icon}
                    color={current.workspace.state.global.color}
                  />
                ) : attached.has(membership.driveId) ? (
                  <Suspense fallback={<WorkspaceTile name={membership.name} />}>
                    <AttachedTile
                      driveId={membership.driveId}
                      name={membership.name}
                    />
                  </Suspense>
                ) : (
                  <WorkspaceTile name={membership.name} />
                )}
                <span className="min-w-0 flex-1 truncate font-medium">
                  {membership.name}
                  {routeFor(membership) !== membership.slug && (
                    <small className="block truncate">
                      {membership.ownerUrl} · {membership.driveId}
                    </small>
                  )}
                </span>
                <UnreadMark workspaceId={membership.workspaceId} />
                {membership.driveId === current?.driveId ? (
                  <RoleLabel role={current.role} />
                ) : attached.has(membership.driveId) ? (
                  <Suspense fallback={null}>
                    <AttachedRole driveId={membership.driveId} />
                  </Suspense>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
        {current && (
          <Button
            variant="ghost"
            size="sm"
            className="justify-start"
            onClick={() => {
              props.onClose();
              go(paths.workspaceSettings(current.slug));
            }}
          >
            <Settings aria-hidden />
            <span className="truncate">
              {t("switcher.settings", {
                name: current.workspace.state.global.name,
              })}
            </span>
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="justify-start"
          onClick={props.onCreate}
        >
          <Plus aria-hidden />
          {t("switcher.create")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="justify-start"
          onClick={() => {
            props.onClose();
            go("/w/join");
          }}
        >
          <Link2 aria-hidden />
          {t("onboarding.name.join")}
        </Button>
      </div>
      <div className="flex min-h-64 flex-col gap-2 p-2">
        {shown && (
          <ProjectsColumn
            key={shown.driveId}
            membership={{ ...shown, slug: routeFor(shown) }}
            attached={attached.has(shown.driveId)}
            onOpen={(href) => {
              props.onClose();
              rememberWorkspace(routeFor(shown));
              go(href);
            }}
            onCreate={beginProject}
          />
        )}
      </div>
    </div>
  );
}

function RoleLabel(props: { role: Role | null }) {
  if (!props.role) return null;
  return (
    <span className="shrink-0 text-xs text-muted-foreground">
      {t(ROLE_LABEL[props.role])}
    </span>
  );
}

/** The tile of a workspace this Connect attached, read from its document. */
function AttachedTile(props: { driveId: string; name: string }) {
  const state = useWorkspaceSummary(props.driveId)?.workspace.state.global;
  return (
    <WorkspaceTile name={props.name} icon={state?.icon} color={state?.color} />
  );
}

/** The role in a workspace this Connect attached, read from its rosters. */
function AttachedRole(props: { driveId: string }) {
  const summary = useWorkspaceSummary(props.driveId);
  return <RoleLabel role={summary?.role ?? null} />;
}

function ProjectsColumn(props: {
  membership: AccountMembership;
  attached: boolean;
  onOpen: (href: string) => void;
  onCreate: (workspaceId: string, slug: string) => void;
}) {
  const current = useOptionalWorkspace();
  const { membership } = props;
  const heading = (
    <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
      {t("switcher.projects", { workspace: membership.name })}
    </p>
  );
  const loading = (
    <p className="px-2 text-xs text-muted-foreground">
      {t("switcher.loading")}
    </p>
  );
  if (current && current.driveId === membership.driveId)
    return (
      <>
        {heading}
        <Suspense fallback={loading}>
          <ProjectList
            workspaceId={current.workspace.header.id}
            slug={current.slug}
            projects={current.projects}
            role={current.role}
            me={current.me}
            onOpen={props.onOpen}
            onCreate={() =>
              props.onCreate(current.workspace.header.id, current.slug)
            }
          />
        </Suspense>
      </>
    );
  if (!props.attached)
    return (
      <>
        {heading}
        <p className="px-2 text-xs text-muted-foreground">
          {t("switcher.notAttached")}
        </p>
      </>
    );
  return (
    <>
      {heading}
      <Suspense fallback={loading}>
        <AttachedProjects
          membership={membership}
          onOpen={props.onOpen}
          onCreate={props.onCreate}
        />
      </Suspense>
    </>
  );
}

function AttachedProjects(props: {
  membership: AccountMembership;
  onOpen: (href: string) => void;
  onCreate: (workspaceId: string, slug: string) => void;
}) {
  const summary = useWorkspaceSummary(props.membership.driveId);
  if (summary === undefined)
    return (
      <p className="px-2 text-xs text-muted-foreground">
        {t("switcher.loading")}
      </p>
    );
  if (summary === null)
    return (
      <p className="px-2 text-xs text-muted-foreground">
        {t("switcher.noProjects")}
      </p>
    );
  return (
    <ProjectList
      workspaceId={summary.workspace.header.id}
      slug={props.membership.slug}
      projects={summary.projects}
      role={summary.role}
      me={undefined}
      onOpen={props.onOpen}
      onCreate={() =>
        props.onCreate(summary.workspace.header.id, props.membership.slug)
      }
    />
  );
}

/**
 * The projects the user can read (12 §4.1): owners and admins see every
 * restricted project, being in every project roster; anyone else sees a
 * restricted one only when its roster holds them.
 */
export function readableProjects(
  projects: readonly ProjectDocument[],
  role: Role | null,
  rosterOf: (rosterId: string) => readonly string[] | undefined,
  me: string | undefined,
) {
  return projects.filter((project) => {
    const state = project.state.global;
    if (!state.key || state.archivedAt) return false;
    if (!state.restricted || atLeast(role, "admin")) return true;
    const members = state.rosterId ? rosterOf(state.rosterId) : undefined;
    return !!me && !!members?.some((m) => m.toLowerCase() === me.toLowerCase());
  });
}

type Sort = "key" | "name";

/** Up to this many visible projects, the switcher lists only All and Hidden. */
export const FEW_PROJECTS = 3;

function ProjectList(props: {
  workspaceId: string;
  slug: string;
  projects: readonly ProjectDocument[];
  role: Role | null;
  me: string | undefined;
  onOpen: (href: string) => void;
  onCreate: () => void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("key");
  const lists = useProjectLists(props.workspaceId);
  const editor = useProjectListEditor(props.workspaceId);
  const record = useRecordRecentProject(props.workspaceId);
  const rosterIds = props.projects
    .map((p) => p.state.global)
    .filter((s) => s.restricted && s.rosterId)
    .map((s) => s.rosterId!);
  const rosters = useDocumentsByIds(
    atLeast(props.role, "admin") || rosterIds.length === 0 ? null : rosterIds,
  );
  const readable = readableProjects(
    props.projects,
    props.role,
    (id) =>
      (
        rosters.find((r) => r.header.id === id)?.state as
          | { global?: { members?: string[] } }
          | undefined
      )?.global?.members,
    props.me,
  );
  const needle = query.trim().toLowerCase();
  const matching = readable.filter(
    (p) =>
      !needle ||
      p.state.global.name.toLowerCase().includes(needle) ||
      p.state.global.key.toLowerCase().includes(needle),
  );
  const byId = new Map(matching.map((p) => [p.header.id, p]));
  const sorted = [...matching].sort((a, b) =>
    sort === "key"
      ? a.state.global.key.localeCompare(b.state.global.key)
      : a.state.global.name.localeCompare(b.state.global.name),
  );
  const pick = (ids: readonly string[]) =>
    ids.map((id) => byId.get(id)).filter((p) => p !== undefined);
  // A short list fits on screen whole, so Starred and Recently opened would
  // only repeat it.
  const few =
    readable.filter((p) => !lists.hidden.has(p.header.id)).length <=
    FEW_PROJECTS;
  const groups: [MessageKey, ProjectDocument[]][] = [
    ["switcher.group.starred", few ? [] : pick(lists.starred)],
    ["switcher.group.recent", few ? [] : pick(lists.recent)],
    [
      "switcher.group.all",
      sorted.filter((p) => !lists.hidden.has(p.header.id)),
    ],
    [
      "switcher.group.hidden",
      sorted.filter((p) => lists.hidden.has(p.header.id)),
    ],
  ];
  const open = (project: ProjectDocument) => {
    record(project.header.id);
    props.onOpen(paths.project(props.slug, project.state.global.key));
  };
  return (
    <>
      <div className="flex items-center gap-1">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("switcher.search")}
          aria-label={t("switcher.search")}
          className="h-8 text-sm"
          autoFocus
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("switcher.sort")}
            >
              <ArrowDownAZ aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={sort}
              onValueChange={(value) => setSort(value as Sort)}
            >
              <DropdownMenuRadioItem value="key">
                {t("switcher.sort.key")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="name">
                {t("switcher.sort.name")}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex max-h-96 flex-col gap-2 overflow-y-auto">
        {readable.length === 0 ? (
          <p className="px-2 text-xs text-muted-foreground">
            {t("switcher.noProjects")}
          </p>
        ) : matching.length === 0 ? (
          <p className="px-2 text-xs text-muted-foreground">
            {t("switcher.noMatch")}
          </p>
        ) : (
          groups
            .filter(([, list]) => list.length > 0)
            .map(([label, list]) => (
              <ProjectGroup key={label} label={t(label)}>
                {list.map((project) => (
                  <ProjectRow
                    key={project.header.id}
                    project={project}
                    starred={lists.starred.includes(project.header.id)}
                    hidden={lists.hidden.has(project.header.id)}
                    onOpen={() => open(project)}
                    onStar={(on) => void editor.star(project.header.id, on)}
                    onHide={(on) => void editor.hide(project.header.id, on)}
                  />
                ))}
              </ProjectGroup>
            ))
        )}
      </div>
      {atLeast(props.role, "admin") && (
        <Button
          variant="ghost"
          size="sm"
          className="justify-start"
          onClick={props.onCreate}
        >
          <Plus aria-hidden />
          {t("switcher.newProject")}
        </Button>
      )}
    </>
  );
}

function ProjectGroup(props: { label: string; children: ReactNode }) {
  return (
    <section aria-label={props.label} className="flex flex-col">
      <p className="px-2 py-1 text-xs text-muted-foreground">{props.label}</p>
      <ul className="flex flex-col">{props.children}</ul>
    </section>
  );
}

function ProjectRow(props: {
  project: ProjectDocument;
  starred: boolean;
  hidden: boolean;
  onOpen: () => void;
  onStar: (on: boolean) => void;
  onHide: (on: boolean) => void;
}) {
  const { name, key, icon, color } = props.project.state.global;
  return (
    <li className="group/project relative flex items-center rounded-md hover:bg-accent focus-within:bg-accent">
      <button
        type="button"
        data-project-row={key}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-start outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onClick={props.onOpen}
      >
        <Tile
          icon={icon}
          color={color}
          fallback={key.slice(0, 4)}
          className="size-7 rounded-md bg-muted font-mono text-[10px] font-semibold uppercase"
        />
        <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{key}</span>
      </button>
      <div className="flex shrink-0 gap-0.5 pe-1 opacity-0 group-hover/project:opacity-100 group-focus-within/project:opacity-100">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-pressed={props.starred}
          aria-label={t(props.starred ? "switcher.unstar" : "switcher.star", {
            name,
          })}
          onClick={() => props.onStar(!props.starred)}
        >
          <Star
            aria-hidden
            className={props.starred ? "fill-current" : undefined}
          />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-pressed={props.hidden}
          aria-label={t(props.hidden ? "switcher.show" : "switcher.hide", {
            name,
          })}
          onClick={() => props.onHide(!props.hidden)}
        >
          {props.hidden ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
        </Button>
      </div>
    </li>
  );
}

/** Create workspace (12 §4.1): the onboarding form, then the new workspace. */
function CreateWorkspaceDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const api = useIndexApi("create");
  const origin = useServiceOrigin("create");
  const go = useGo();
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle className="sr-only">
          {t("switcher.createTitle")}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {t("onboarding.workspace.body")}
        </DialogDescription>
        {api && (
          <CreateWorkspaceForm
            api={api}
            onCreated={async (created) => {
              if (origin) await attachRemoteDrive(origin, created.driveId);
              rememberWorkspace(created.slug);
              props.onOpenChange(false);
              go(paths.workspace(created.slug));
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
