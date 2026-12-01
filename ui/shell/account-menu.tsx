import {
  logout,
  openRenown,
  showPHModal,
  useUser,
} from "@powerhousedao/reactor-browser";
import { User } from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import { t } from "../strings/index.js";

export function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** The signed-in account's name, or its short address. */
export function useAccount() {
  const user = useUser();
  if (!user) return undefined;
  const short = shortAddress(user.address);
  return {
    address: user.address,
    short,
    name: user.profile?.username ?? short,
  };
}

export function Avatar(props: { label: string | undefined }) {
  return (
    <span
      aria-hidden
      className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium uppercase text-muted-foreground"
    >
      {props.label ? (
        props.label.replace(/^0x/, "").slice(0, 1)
      ) : (
        <User className="size-3.5" />
      )}
    </span>
  );
}

/** The account menu, opened from the sidebar footer and the header avatar. */
export function AccountMenu(props: {
  trigger: ReactNode;
  align?: "start" | "end";
}) {
  const account = useAccount();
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
            <DropdownMenuItem onSelect={() => openRenown()}>
              {t("account.profile")}
            </DropdownMenuItem>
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
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
