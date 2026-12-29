import { useDriveSession, driveSettings } from "../../lib/drive-context.js";
import { useRouterState } from "@tanstack/react-router";
import {
  ArrowLeft,
  Bell,
  Bot,
  ChevronRight,
  FolderKanban,
  HardDrive,
  Info,
  MonitorSmartphone,
  Settings,
  SlidersHorizontal,
  Sun,
  Ticket,
  User,
  Users,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { GitHubMark } from "../../components/github-mark.js";
import { Tile } from "../../components/tile.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { atLeast, type Role, type WorkspaceData } from "../../lib/workspace.js";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../../components/ui/sidebar.js";
import { AppLink, paths } from "../../lib/links.js";
import { Avatar, useAccount } from "../../shell/account-menu.js";
import { t, type MessageKey } from "../../strings/index.js";
import { useBackupOffered } from "./backup-offered.js";

/** Who is looking, for the sections some roles or computers don't get. */
type Viewer = { role: Role | null; backup: boolean };

export type SettingsSection = {
  /** The URL segment. */
  section: string;
  label: MessageKey;
  icon?: ComponentType<{ className?: string }>;
  shown?: (viewer: Viewer) => boolean;
};

/**
 * The workspace door (12 §5.9): the workspace's own settings, and the
 * member's in it. Invites & roles shows a member only a permission note, so
 * it is for admins; GitHub lets a member connect their own account.
 */
export const WORKSPACE_SECTIONS: SettingsSection[] = [
  { section: "general", label: "settings.general", icon: Settings },
  { section: "members", label: "settings.members", icon: Users },
  {
    section: "invites",
    label: "settings.invites",
    icon: Ticket,
    shown: ({ role }) => atLeast(role, "admin"),
  },
  { section: "agents", label: "settings.agents", icon: Bot },
  {
    section: "github",
    label: "settings.github",
    icon: GitHubMark,
    shown: ({ role }) => atLeast(role, "member"),
  },
  { section: "projects", label: "settings.projects", icon: FolderKanban },
];
export const MEMBER_SECTIONS: SettingsSection[] = [
  { section: "profile", label: "settings.profile", icon: User },
];
/** The account door: what follows the account, then what stays on this computer. */
export const ACCOUNT_SECTIONS: SettingsSection[] = [
  {
    section: "preferences",
    label: "settings.preferences",
    icon: SlidersHorizontal,
  },
  { section: "notifications", label: "settings.notifications", icon: Bell },
  { section: "my-agents", label: "settings.myAgents", icon: Bot },
  { section: "devices", label: "settings.devices", icon: MonitorSmartphone },
];
export const DEVICE_SECTIONS: SettingsSection[] = [
  { section: "appearance", label: "settings.appearance", icon: Sun },
  {
    section: "backup",
    label: "settings.backup",
    icon: HardDrive,
    shown: ({ backup }) => backup,
  },
  { section: "about", label: "settings.about", icon: Info },
];
export const PROJECT_SECTIONS: SettingsSection[] = [
  { section: "general", label: "settings.general" },
  { section: "statuses", label: "settings.statuses" },
  { section: "labels", label: "settings.labels" },
  { section: "repositories", label: "settings.repositories" },
  { section: "automation", label: "settings.automation" },
  { section: "features", label: "settings.features" },
];

/** Which settings area a section of `/$workspace/settings/<section>` opens. */
export type SettingsDoor = "workspace" | "account";

export function settingsDoor(section: string): SettingsDoor {
  return [...ACCOUNT_SECTIONS, ...DEVICE_SECTIONS].some(
    (each) => each.section === section,
  )
    ? "account"
    : "workspace";
}

export type SettingsLocation =
  | { scope: "workspace"; slug: string; section: string }
  | { scope: "project"; slug: string; key: string; section: string };

/** Which settings page a path is, or null outside settings. */
export function settingsLocation(pathname: string): SettingsLocation | null {
  const parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[1]?.toLowerCase() === "settings") {
    return {
      scope: "workspace",
      slug: parts[0],
      section: parts[2] ?? "general",
    };
  }
  if (
    parts.length >= 3 &&
    parts[2]?.toLowerCase() === "settings" &&
    parts[1] !== "issue"
  ) {
    return {
      scope: "project",
      slug: parts[0],
      key: parts[1],
      section: parts[3] ?? "general",
    };
  }
  return null;
}

/**
 * Whether the sidebar footer's Settings row reads as the current page: on
 * workspace and project settings, not in the account door, which the account
 * menu opens.
 */
export function settingsRowActive(where: SettingsLocation | null): boolean {
  if (!where) return false;
  return (
    where.scope === "project" || settingsDoor(where.section) === "workspace"
  );
}

/** The settings page of the current URL, or null outside settings. */
export function useSettingsLocation() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return settingsLocation(pathname);
}

/** The workspace's name, or the project's, for "Back to …" (12 §4.1). */
export function settingsBackName(
  where: SettingsLocation,
  data: WorkspaceData | null,
): string {
  if (where.scope === "workspace")
    return data?.workspace.state.global.name ?? where.slug;
  const key = where.key.toUpperCase();
  return (
    data?.projects.find((p) => p.state.global.key.toUpperCase() === key)?.state
      .global.name ?? where.key
  );
}

/** The sidebar's settings mode (12 §4.1): Back, then the sections of the door; null outside settings. */
export function SettingsNav() {
  const where = useSettingsLocation();
  const drive = useDriveSession();
  const data = useOptionalWorkspace();
  const viewer: Viewer = {
    role: data?.role ?? null,
    backup: useBackupOffered(),
  };
  if (!where) return null;
  const back =
    where.scope === "workspace"
      ? paths.workspace(where.slug)
      : paths.project(where.slug, where.key);
  const name = settingsBackName(where, data);
  const group = (label: string, sections: SettingsSection[]) => (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarMenu>
        {sections
          .filter(
            (each) =>
              !drive ||
              where.scope === "project" ||
              driveSettings.has(each.section),
          )
          .filter((each) => each.shown?.(viewer) ?? true)
          .map(({ section, label, icon: Icon }) => (
            <SidebarMenuItem key={section}>
              <SidebarMenuButton asChild isActive={where.section === section}>
                <AppLink
                  href={
                    where.scope === "workspace"
                      ? paths.workspaceSettings(where.slug, section)
                      : paths.projectSettings(where.slug, where.key, section)
                  }
                >
                  {Icon && <Icon />}
                  <span>{t(label)}</span>
                </AppLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
      </SidebarMenu>
    </SidebarGroup>
  );
  return (
    <>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild>
              <AppLink href={back}>
                <ArrowLeft />
                <span>{t("settings.back", { name })}</span>
              </AppLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      {where.scope === "project" ? (
        group(t("settings.group.project", { key: where.key }), PROJECT_SECTIONS)
      ) : settingsDoor(where.section) === "workspace" ? (
        <>
          {group(t("settings.group.workspace"), WORKSPACE_SECTIONS)}
          {group(t("settings.group.member", { name }), MEMBER_SECTIONS)}
          <CrossLink
            caption={t("settings.cross.account")}
            href={paths.workspaceSettings(where.slug, "preferences")}
            mark={<AccountMark />}
            label={t("settings.cross.account.link")}
          />
        </>
      ) : (
        <>
          {group(t("settings.group.account"), ACCOUNT_SECTIONS)}
          {group(t("settings.group.device"), DEVICE_SECTIONS)}
          <CrossLink
            caption={t("settings.cross.workspace", { name })}
            href={paths.workspaceSettings(where.slug, "general")}
            mark={
              <Tile
                icon={data?.workspace.state.global.icon}
                color={data?.workspace.state.global.color}
                fallback={name.slice(0, 1).toUpperCase()}
                className="size-5 rounded-sm bg-primary text-[10px] font-semibold text-primary-foreground"
              />
            }
            label={t("settings.cross.workspace.link", { name })}
          />
        </>
      )}
    </>
  );
}

function AccountMark() {
  const account = useAccount();
  return <Avatar address={account?.address} className="size-5" />;
}

/** The link at the foot of one door to the other, with a line on what is there. */
function CrossLink(props: {
  caption: string;
  href: string;
  mark: ReactNode;
  label: string;
}) {
  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <div className="flex flex-col gap-1.5 rounded-lg border border-dashed border-sidebar-border p-2.5 text-xs text-muted-foreground">
        <p>{props.caption}</p>
        <AppLink
          href={props.href}
          className="flex items-center gap-2 text-[13px] font-medium text-sidebar-foreground hover:underline"
        >
          {props.mark}
          <span className="truncate">{props.label}</span>
          <ChevronRight aria-hidden className="size-3.5 shrink-0" />
        </AppLink>
      </div>
    </SidebarGroup>
  );
}
