import { KeyRound, X } from "lucide-react";
import { Button } from "../components/ui/button.js";
import { useSignInNotice, type SignInNotice } from "../lib/sign-in-notice.js";
import { formatRelativeDay, formatTime } from "../strings/dates.js";
import { t } from "../strings/index.js";

/**
 * The banner of 12 §4.4 for a credential that runs out soon, or that the
 * desktop's Switchboard no longer accepts (04 "Expiry"). The first can be
 * dismissed, which leaves the notice in the account menu.
 */
export function CredentialBanner() {
  const { notice, dismiss, signInAgain } = useSignInNotice() ?? {};
  if (!notice || (notice.kind === "expiring" && notice.dismissed)) return null;
  const kept = notice.kind === "expiring" && notice.kept;
  return (
    <div
      role="status"
      className="flex min-h-9 items-center gap-2 bg-muted px-4 text-xs"
    >
      <KeyRound aria-hidden className="size-3.5 shrink-0 text-warning" />
      <span className="flex-1">{bannerText(notice)}</span>
      {!kept && (
        <Button variant="ghost" size="sm" onClick={signInAgain}>
          {t("banner.signInAgain")}
        </Button>
      )}
      {notice.kind === "expiring" && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("banner.dismiss")}
          onClick={dismiss}
        >
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}

function bannerText(notice: SignInNotice): string {
  if (notice.kind === "expired") return t("banner.signInExpired");
  return t(notice.kept ? "banner.signInKept" : "banner.signInExpires", {
    day: formatRelativeDay(notice.expiresAt),
    time: formatTime(notice.expiresAt),
  });
}
