import { useDriveSession, driveSettings } from "../lib/drive-context.js";
import { showPHModal, useRenownAuth } from "@powerhousedao/reactor-browser";
import {
  ArrowRight,
  Bell,
  Bot,
  CircleUserRound,
  LogIn,
  User,
} from "lucide-react";
import type { ReactNode } from "react";
import { Identicon } from "../components/identicon.js";
import { useAccount as useAccountDocument } from "../lib/account.js";
import { AppLink, paths } from "../lib/links.js";
import { useSignInNotice } from "../lib/sign-in-notice.js";
import { signOut } from "../lib/sign-in.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import { shortAddress } from "../../document-models/shared/handles.js";
import { cn } from "../lib/utils.js";
import { formatRelativeDay, formatTime } from "../strings/dates.js";
import { t } from "../strings/index.js";
import { syncLabel, useSyncStatus, type SyncStatus } from "./sync-status.js";
import { ThemeRow } from "./theme-menu.js";

/**
 * The signed-in account's address and the name it shows (04 "Identity in
 * the app"): the account's own name, else its profile's in this workspace,
 * else the Renown name, else the short address. `handle` is the profile's
 * in this workspace, undefined outside one.
 */
export function useAccount() {
  const auth = useRenownAuth();
  const document = useAccountDocument();
  const workspace = useOptionalWorkspace();
  if (!auth.address) return undefined;
  // Renown reports the EIP-55 form; users are identified by the lowercase one.
  const address = auth.address.toLowerCase();
  const short = shortAddress(address);
  const profile = workspace?.workspace.state.global.members.find(
    (member) => member.address.toLowerCase() === address,
  );
  const name =
    (document.status === "ready" ? document.displayName : null) ||
    profile?.displayName ||
    auth.displayName ||
    short;
  return { address, short, name, handle: profile?.handle };
}

/** The account's identicon, or a person icon when signed out. */
export function Avatar(props: {
  address: string | undefined;
  className?: string;
}) {
  if (props.address)
    return (
      <Identicon seed={props.address} size={24} className={props.className} />
    );
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground",
        props.className,
      )}
    >
      <User className="size-3.5" />
    </span>
  );
}

/** The account menu, opened from the account row in the sidebar footer. */
export function AccountMenu(props: { trigger: ReactNode }) {
  const account = useAccount();
  const { openProfile } = useRenownAuth();
  const slug = useOptionalWorkspace()?.slug;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{props.trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {account ? (
          <>
            <DropdownMenuLabel className="flex flex-col">
              <span className="truncate text-sm font-medium">
                {account.name}
              </span>
              {account.handle && (
                <span className="truncate text-xs font-normal text-muted-foreground">
                  @{account.handle}
                </span>
              )}
            </DropdownMenuLabel>
            <SyncSection slug={slug} signedIn />
            <SignInSection />
            {slug ? (
              <AccountSettingsItems slug={slug} />
            ) : (
              <DropdownMenuSeparator />
            )}
            <DropdownMenuItem
              onSelect={() =>
                void navigator.clipboard.writeText(account.address)
              }
            >
              {t("account.copyAddress")}
            </DropdownMenuItem>
            {/* openRenown() without a profile id starts a sign-in. */}
            <DropdownMenuItem onSelect={openProfile}>
              {t("account.profile")}
            </DropdownMenuItem>
            <ThemeRow />
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void signOut()}>
              {t("account.signOut")}
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              {t("account.signedOut")}
            </DropdownMenuLabel>
            <SyncSection slug={slug} signedIn={false} />
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => showPHModal({ type: "login" })}>
              {t("account.signIn")}
            </DropdownMenuItem>
            <ThemeRow />
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const DOT: Record<SyncStatus["kind"], string> = {
  synced: "bg-muted-foreground",
  connecting: "animate-pulse bg-muted-foreground motion-reduce:animate-none",
  offline: "bg-warning",
  signIn: "bg-warning",
  github: "bg-destructive",
};

/** Where sync stands (12 §4.1), and the way to fix it. */
function SyncSection(props: { slug: string | undefined; signedIn: boolean }) {
  const status = useSyncStatus();
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="flex items-center gap-2 text-xs font-normal">
        <span
          aria-hidden
          className={cn("size-1.5 shrink-0 rounded-full", DOT[status.kind])}
        />
        {syncLabel(status)}
      </DropdownMenuLabel>
      {status.kind === "signIn" && props.signedIn && (
        <DropdownMenuItem onSelect={() => showPHModal({ type: "login" })}>
          <LogIn aria-hidden />
          {t("account.signIn")}
        </DropdownMenuItem>
      )}
      {status.kind === "github" && props.slug && (
        <DropdownMenuItem asChild>
          <AppLink
            href={paths.projectSettings(
              props.slug,
              status.projectKey,
              "repositories",
            )}
          >
            <ArrowRight aria-hidden />
            {t("sync.github.review")}
          </AppLink>
        </DropdownMenuItem>
      )}
    </>
  );
}

/** When the sign-in runs out, once its banner was dismissed (12 §4.4). */
function SignInSection() {
  const { notice, signInAgain } = useSignInNotice() ?? {};
  if (notice?.kind !== "expiring" || !notice.dismissed) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="flex items-center gap-2 text-xs font-normal">
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full bg-warning"
        />
        {t("account.signInExpires", {
          day: formatRelativeDay(notice.expiresAt),
          time: formatTime(notice.expiresAt),
        })}
      </DropdownMenuLabel>
      {!notice.kept && (
        <DropdownMenuItem onSelect={signInAgain}>
          <LogIn aria-hidden />
          {t("banner.signInAgain")}
        </DropdownMenuItem>
      )}
    </>
  );
}

const ACCOUNT_ITEMS = [
  ["preferences", CircleUserRound, "account.settings"],
  ["notifications", Bell, "account.notifications"],
  ["my-agents", Bot, "account.agents"],
] as const;

/** The account door's pages (12 §4.1), under the open workspace's URL. */
function AccountSettingsItems(props: { slug: string }) {
  const drive = useDriveSession();
  return (
    <>
      <DropdownMenuSeparator />
      {ACCOUNT_ITEMS.filter(
        ([section]) => !drive || driveSettings.has(section),
      ).map(([section, Icon, label]) => (
        <DropdownMenuItem key={section} asChild>
          <AppLink href={paths.workspaceSettings(props.slug, section)}>
            <Icon aria-hidden />
            {t(label)}
          </AppLink>
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
    </>
  );
}
