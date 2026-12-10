import {
  logout,
  showPHModal,
  useRenownAuth,
} from "@powerhousedao/reactor-browser";
import { User } from "lucide-react";
import type { ReactNode } from "react";
import { Identicon } from "../components/identicon.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import { cn } from "../lib/utils.js";
import { t } from "../strings/index.js";
import { ThemeRow } from "./theme-menu.js";

export function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * The signed-in account's address and display data from `useRenownAuth()`
 * (04 "Identity in the app"): the Renown name, else the short address.
 */
export function useAccount() {
  const auth = useRenownAuth();
  if (!auth.address) return undefined;
  // Renown reports the EIP-55 form; users are identified by the lowercase one.
  const address = auth.address.toLowerCase();
  const short = shortAddress(address);
  const displayName = auth.displayName;
  return { address, short, name: displayName ?? short };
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

/** The account menu, opened from the sidebar footer and the header avatar. */
export function AccountMenu(props: {
  trigger: ReactNode;
  align?: "start" | "end";
}) {
  const account = useAccount();
  const { openProfile } = useRenownAuth();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{props.trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align={props.align ?? "start"} className="w-56">
        {account ? (
          <>
            <DropdownMenuLabel className="flex flex-col">
              <span className="text-sm font-medium">{account.name}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {account.short}
              </span>
            </DropdownMenuLabel>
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
