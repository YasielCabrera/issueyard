import { DriveStatus } from "../embedded/drive-status.js";
import { DriveConnection } from "./drive-connection.js";
import { useDriveSession } from "../lib/drive-context.js";
import { useDrives } from "@powerhousedao/reactor-browser";
import { PanelLeft, Search } from "lucide-react";
import { Button } from "../components/ui/button.js";
import { Separator } from "../components/ui/separator.js";
import { useSidebar } from "../components/ui/sidebar.js";
import { t } from "../strings/index.js";
import { useViewsWorkspace } from "../screens/views/data/use-workspace.js";
import { HeaderBreadcrumb } from "./breadcrumb.js";
import { openPalette } from "./command-palette.js";
import { useUpdatePending } from "./sidebar-update.js";
import { NewIssueButton } from "../screens/issue/new-issue-button.js";

/** The 48 px header (12 §4.2). Empty until drives arrive, so the prerendered
 * loading screen never touches `window`. */
export function Header() {
  const drives = useDrives();
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
      {drives && <HeaderItems />}
    </header>
  );
}

function HeaderItems() {
  const { toggleSidebar, isMobile } = useSidebar();
  // On a narrow window the sidebar is hidden, and with it the update button.
  const updatePending = useUpdatePending() && isMobile;
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  const workspace = useViewsWorkspace();
  const installed = !!useDriveSession();
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("header.toggleSidebar")}
        onClick={toggleSidebar}
        className="relative"
      >
        <PanelLeft />
        {updatePending && (
          <>
            <span
              aria-hidden
              className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-foreground ring-2 ring-background"
            />
            <span className="sr-only">{t("update.button.pending")}</span>
          </>
        )}
      </Button>
      <Separator
        orientation="vertical"
        className="data-[orientation=vertical]:h-4"
      />
      <HeaderBreadcrumb />
      <Button
        variant="outline"
        size="sm"
        disabled={!workspace}
        onClick={openPalette}
        className="w-80 min-w-0 shrink justify-start font-normal text-muted-foreground"
      >
        <Search />
        <span className="flex-1 truncate text-start">{t("header.search")}</span>
        <kbd className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px]">
          {t("header.searchShortcut", { mod })}
        </kbd>
      </Button>
      {installed && <DriveStatus />}
      <DriveConnection />
      <NewIssueButton />
    </>
  );
}
