import { useRouterState } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import type { WorkspaceData } from "../../lib/workspace.js";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../../components/ui/sidebar.js";
import { AppLink, paths } from "../../lib/links.js";
import { t, type MessageKey } from "../../strings/index.js";

/** The workspace and account sections (12 §5.9), in sidebar order, with their URL segment. */
export const WORKSPACE_SECTIONS: [string, MessageKey][] = [
  ["general", "settings.general"],
  ["members", "settings.members"],
  ["invites", "settings.invites"],
  ["notifications", "settings.notifications"],
  ["agents", "settings.agents"],
  ["github", "settings.github"],
  ["projects", "settings.projects"],
];
export const ACCOUNT_SECTIONS: [string, MessageKey][] = [
  ["preferences", "settings.preferences"],
  ["desktop-notifications", "settings.desktopNotifications"],
  ["home", "settings.home"],
  ["devices", "settings.devices"],
  ["my-agents", "settings.myAgents"],
  ["about", "settings.about"],
];
export const PROJECT_SECTIONS: [string, MessageKey][] = [
  ["general", "settings.general"],
  ["statuses", "settings.statuses"],
  ["labels", "settings.labels"],
  ["repositories", "settings.repositories"],
  ["automation", "settings.automation"],
  ["features", "settings.features"],
];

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

/** The sidebar's settings mode (12 §4.1): Back, then the sections; null outside settings. */
export function SettingsNav() {
  const where = useSettingsLocation();
  const data = useOptionalWorkspace();
  if (!where) return null;
  const back =
    where.scope === "workspace"
      ? paths.workspace(where.slug)
      : paths.project(where.slug, where.key);
  const name = settingsBackName(where, data);
  const item = (href: string, label: MessageKey, active: boolean) => (
    <SidebarMenuItem key={href}>
      <SidebarMenuButton asChild isActive={active}>
        <AppLink href={href}>
          <span>{t(label)}</span>
        </AppLink>
      </SidebarMenuButton>
    </SidebarMenuItem>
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
      {where.scope === "workspace" ? (
        <>
          <SidebarGroup>
            <SidebarGroupLabel>
              {t("settings.scope.workspace")}
            </SidebarGroupLabel>
            <SidebarMenu>
              {WORKSPACE_SECTIONS.map(([section, label]) =>
                item(
                  paths.workspaceSettings(where.slug, section),
                  label,
                  where.section === section,
                ),
              )}
            </SidebarMenu>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarGroupLabel>{t("settings.scope.account")}</SidebarGroupLabel>
            <SidebarMenu>
              {ACCOUNT_SECTIONS.map(([section, label]) =>
                item(
                  paths.workspaceSettings(where.slug, section),
                  label,
                  where.section === section,
                ),
              )}
            </SidebarMenu>
          </SidebarGroup>
        </>
      ) : (
        <SidebarGroup>
          <SidebarGroupLabel>
            {t("settings.scope.project", { key: where.key })}
          </SidebarGroupLabel>
          <SidebarMenu>
            {PROJECT_SECTIONS.map(([section, label]) =>
              item(
                paths.projectSettings(where.slug, where.key, section),
                label,
                where.section === section,
              ),
            )}
          </SidebarMenu>
        </SidebarGroup>
      )}
    </>
  );
}
