import { useDrives } from "@powerhousedao/reactor-browser";
import type { LucideIcon } from "lucide-react";
import {
  ChevronDown,
  ChevronsUpDown,
  Gauge,
  Inbox,
  ListTodo,
  Rows3,
  Settings,
} from "lucide-react";
import packageJson from "../../package.json" with { type: "json" };
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../components/ui/sidebar.js";
import { Skeleton } from "../components/ui/skeleton.js";
import type { MessageKey } from "../strings/index.js";
import { t } from "../strings/index.js";
import { AccountMenu, Avatar, useAccount } from "./account-menu.js";
import {
  SettingsNav,
  useSettingsLocation,
} from "../screens/settings/settings-nav.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import { WorkspaceNav } from "./sidebar-workspace.js";

const mainItems: [MessageKey, LucideIcon][] = [
  ["sidebar.nav.inbox", Inbox],
  ["sidebar.nav.myTickets", ListTodo],
  ["sidebar.nav.allTickets", Rows3],
  ["sidebar.nav.dashboards", Gauge],
];

/** The sidebar (12 §4.1) in its M0 state: no workspace model exists yet, so
 * the switcher shows the product name and the nav items are disabled. While
 * drives are undefined (the prerendered loading screen, boot) it shows
 * skeleton rows. */
export function AppSidebar() {
  const drives = useDrives();
  const inSettings = useSettingsLocation() !== null;
  const workspace = useOptionalWorkspace();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              disabled
              aria-label={t("sidebar.switcher.label")}
            >
              <span
                aria-hidden
                className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground"
              >
                {(workspace?.workspace.state.global.name ?? t("app.name"))
                  .slice(0, 1)
                  .toUpperCase()}
              </span>
              <span className="truncate font-medium">
                {workspace?.workspace.state.global.name ?? t("app.name")}
              </span>
              <ChevronDown className="ms-auto" />
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <nav aria-label={t("sidebar.label")} className="contents">
        <SidebarContent>
          {!drives ? (
            <NavSkeleton />
          ) : inSettings ? (
            <SettingsNav />
          ) : workspace ? (
            <WorkspaceNav />
          ) : (
            <NavItems />
          )}
        </SidebarContent>
      </nav>
      <SidebarFooter>{drives && <Footer />}</SidebarFooter>
    </Sidebar>
  );
}

function NavItems() {
  return (
    <>
      <SidebarGroup>
        <SidebarMenu>
          {mainItems.map(([label, Icon]) => (
            <SidebarMenuItem key={label}>
              <SidebarMenuButton disabled title={t("sidebar.unavailable")}>
                <Icon />
                <span>{t(label)}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>{t("sidebar.projects")}</SidebarGroupLabel>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton disabled title={t("sidebar.unavailable")}>
              <Settings />
              <span>{t("sidebar.settings")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
    </>
  );
}

const skeletonWidths = ["w-24", "w-28", "w-20", "w-32"];

function NavSkeleton() {
  return (
    <SidebarGroup className="gap-2">
      {skeletonWidths.map((width) => (
        <div key={width} className="flex h-8 items-center gap-2 px-2">
          <Skeleton className="size-4 rounded-sm" />
          <Skeleton className={`h-3.5 ${width}`} />
        </div>
      ))}
    </SidebarGroup>
  );
}

function Footer() {
  const account = useAccount();
  return (
    <>
      <div className="flex items-center gap-2 px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:justify-center">
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
        />
        <span className="group-data-[collapsible=icon]:hidden">
          {t("sync.synced")}
        </span>
      </div>
      <SidebarMenu>
        <SidebarMenuItem>
          <AccountMenu
            trigger={
              <SidebarMenuButton aria-label={t("account.menu")}>
                <Avatar label={account?.name} />
                <span className="truncate">
                  {account?.name ?? t("account.signedOut")}
                </span>
                <ChevronsUpDown className="ms-auto" />
              </SidebarMenuButton>
            }
          />
        </SidebarMenuItem>
      </SidebarMenu>
      <p className="px-2 text-[11px] text-muted-foreground group-data-[collapsible=icon]:hidden">
        {t("app.version", { version: packageJson.version })}
      </p>
    </>
  );
}
