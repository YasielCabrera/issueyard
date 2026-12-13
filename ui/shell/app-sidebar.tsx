import { useDrives } from "@powerhousedao/reactor-browser";
import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import {
  ChevronsUpDown,
  Gauge,
  Inbox,
  ListTodo,
  Rows3,
  Settings,
} from "lucide-react";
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
  settingsRowActive,
  useSettingsLocation,
} from "../screens/settings/settings-nav.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import { cn } from "../lib/utils.js";
import { WorkspaceNav } from "./sidebar-workspace.js";
import { SidebarUpdateButton } from "./sidebar-update.js";
import { needsAttention, syncLabel, useSyncStatus } from "./sync-status.js";
import { WorkspaceSwitcher } from "./workspace-switcher.js";

const mainItems: [MessageKey, LucideIcon][] = [
  ["sidebar.nav.inbox", Inbox],
  ["sidebar.nav.myIssues", ListTodo],
  ["sidebar.nav.allIssues", Rows3],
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
        {drives ? <WorkspaceSwitcher /> : <SwitcherSkeleton />}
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
    </>
  );
}

/** The header row while drives are undefined (the prerendered loading screen). */
function SwitcherSkeleton() {
  return (
    <div className="flex h-8 items-center gap-2 px-2">
      <Skeleton className="size-6 rounded-md" />
      <Skeleton className="h-3.5 w-24" />
    </div>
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
  const workspace = useOptionalWorkspace();
  const inSettings = settingsRowActive(useSettingsLocation());
  const sync = useSyncStatus();
  const attention = needsAttention(sync);
  return (
    <SidebarMenu>
      <SidebarMenuItem className="flex items-center gap-1 group-data-[collapsible=icon]:flex-col-reverse">
        {workspace ? (
          <SidebarMenuButton asChild isActive={inSettings}>
            <Link
              to="/$workspace/settings"
              params={{ workspace: workspace.slug }}
            >
              <Settings />
              <span>{t("sidebar.settings")}</span>
            </Link>
          </SidebarMenuButton>
        ) : (
          <SidebarMenuButton disabled title={t("sidebar.unavailable")}>
            <Settings />
            <span>{t("sidebar.settings")}</span>
          </SidebarMenuButton>
        )}
        <SidebarUpdateButton />
      </SidebarMenuItem>
      <SidebarMenuItem>
        <AccountMenu
          trigger={
            <SidebarMenuButton
              aria-label={
                attention
                  ? t("account.menu.attention", { status: syncLabel(sync) })
                  : t("account.menu")
              }
            >
              <span className="relative shrink-0">
                <Avatar address={account?.address} />
                {attention && (
                  <span
                    aria-hidden
                    data-slot="sync-badge"
                    className={cn(
                      "absolute -end-0.5 -bottom-0.5 grid size-3 group-data-[collapsible=icon]:end-0 place-items-center rounded-full text-[9px] leading-none font-bold text-background ring-2 ring-sidebar",
                      sync.kind === "github" ? "bg-destructive" : "bg-warning",
                    )}
                  >
                    !
                  </span>
                )}
              </span>
              <span className="truncate">
                {account?.name ?? t("account.signedOut")}
              </span>
              <ChevronsUpDown className="ms-auto" />
            </SidebarMenuButton>
          }
        />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
