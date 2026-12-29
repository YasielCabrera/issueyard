import { useDriveSession } from "../lib/drive-context.js";
import { useTheme } from "@powerhousedao/reactor-browser";
import { Toaster } from "../components/ui/sonner.js";
import { ClientOnly } from "../lib/client-only.js";
import { InboxSignals } from "../screens/inbox/signals.js";
import { NewInitiativeHost } from "../screens/initiatives/new-initiative-host.js";
import { CreateProjectHost } from "../screens/project/create-project-host.js";
import { ShellWorkspace, Recovery } from "../lib/workspace-shell.js";
import { CommandLayer } from "./command-palette.js";
import type { ReactNode } from "react";
import { SidebarProvider } from "../components/ui/sidebar.js";
import { TooltipProvider } from "../components/ui/tooltip.js";
import { AppSidebar } from "./app-sidebar.js";
import { CredentialBanner } from "./credential-banner.js";
import { Header } from "./header.js";
import { HostKeyNotice } from "./host-key-notice.js";
import { NameGate } from "./name-gate.js";
import { PairAgentArrival } from "./pair-agent-arrival.js";
import { RememberAccount } from "./session-gate.js";
import { StartTasks } from "./start-tasks.js";
import { UpdateTakeOver } from "./sidebar-update.js";
import { UpdateRequired } from "./update-required.js";
import { GitHubStatePreference } from "../screens/issue/github-state.js";
import { AgentRequestsHost } from "../screens/settings/agents/agent-requests.js";

/** The sidebar's open state persists per device in shadcn's cookie. */
function sidebarOpenAtStart() {
  if (typeof document === "undefined") return true;
  // Below 1024 px the sidebar starts as the rail (12 §7); below 768 px it is
  // a sheet, which opens on its own.
  if (window.innerWidth < 1024) return false;
  return !document.cookie.split("; ").includes("sidebar_state=false");
}

/** The app shell (12 §4): sidebar, header, and the page in `main`. */
export function Shell(props: { children: ReactNode }) {
  // useTheme() applies the stored theme and follows other tabs' choices; the
  // header's menu mounts only once drives arrive, so the shell calls it too.
  useTheme();
  const installed = !!useDriveSession();
  return (
    <ShellWorkspace>
      <GitHubStatePreference>
        <CreateProjectHost>
          <TooltipProvider>
            <SidebarProvider
              defaultOpen={sidebarOpenAtStart()}
              className="h-svh min-h-0"
            >
              <AppSidebar />
              <div
                data-slot="shell-content"
                className="flex min-w-0 flex-1 flex-col bg-background text-foreground"
              >
                <Header />
                <UpdateRequired />
                <Recovery />
                {installed ? (
                  <CredentialBanner />
                ) : (
                  <HostKeyNotice>
                    <CredentialBanner />
                  </HostKeyNotice>
                )}
                <main className="relative min-h-0 flex-1">
                  {props.children}
                </main>
              </div>
              <CommandLayer />
            </SidebarProvider>
            {/* The app's only Toaster: sonner renders every toast in each one
              mounted, and a toast's content can hold a tooltip. */}
            <Toaster position="bottom-right" visibleToasts={3} />
            <ClientOnly>
              <InboxSignals />
              <NewInitiativeHost />
              {!installed && (
                <>
                  <RememberAccount />
                  <UpdateTakeOver />
                  <StartTasks />
                  <NameGate />
                  <PairAgentArrival />
                  <AgentRequestsHost />
                </>
              )}
            </ClientOnly>
          </TooltipProvider>
        </CreateProjectHost>
      </GitHubStatePreference>
    </ShellWorkspace>
  );
}
