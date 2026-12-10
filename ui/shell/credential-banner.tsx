import { openRenown } from "@powerhousedao/reactor-browser";
import { KeyRound } from "lucide-react";
import { Button } from "../components/ui/button.js";
import { useSignInRefused } from "../lib/sign-in-refusal.js";
import { useCredentialRenewal } from "../lib/use-credential-renewal.js";
import { t } from "../strings/index.js";

/**
 * The banner of 12 §4.4 for a credential that couldn't be renewed, or that
 * the desktop's Switchboard no longer accepts (04 "Expiry"). Signing in
 * again through Renown issues a new one.
 */
export function CredentialBanner() {
  const status = useCredentialRenewal();
  const refused = useSignInRefused();
  if (status !== "failed" && !refused) return null;
  return (
    <div
      role="status"
      className="flex h-9 items-center gap-2 bg-muted px-4 text-xs"
    >
      <KeyRound aria-hidden className="size-3.5 text-warning" />
      <span className="flex-1">
        {t(refused ? "banner.signInRefused" : "banner.renewalFailed")}
      </span>
      <Button variant="ghost" size="sm" onClick={() => openRenown()}>
        {t("banner.signInAgain")}
      </Button>
    </div>
  );
}
