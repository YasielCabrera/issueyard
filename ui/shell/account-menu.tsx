import {
  logout,
  showPHModal,
  useRenownAuth,
} from "@powerhousedao/reactor-browser";
import { User } from "lucide-react";
import type { ReactNode } from "react";
import { Identicon } from "../components/identicon.js";
import { useAccount as useAccountDocument } from "../lib/account.js";
import { useGo } from "../lib/links.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import { shortAddress } from "../lib/short-address.js";
import { cn } from "../lib/utils.js";
import { t } from "../strings/index.js";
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
  const workspace = useOptionalWorkspace();
  const go = useGo();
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
            <DropdownMenuSeparator />
            {workspace && (
              <DropdownMenuItem
                onSelect={() => go(`/${workspace.slug}/settings/preferences`)}
              >
                {t("account.profileSettings")}
              </DropdownMenuItem>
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
            <DropdownMenuItem onSelect={() => void logout()}>
              {t("account.signOut")}
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              {t("account.signedOut")}
            </DropdownMenuLabel>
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
