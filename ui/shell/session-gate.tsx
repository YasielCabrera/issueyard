import { useUser } from "@powerhousedao/reactor-browser";
import { useRouter } from "@tanstack/react-router";
import { Activity, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  forgetAccount,
  rememberAccount,
  useLastAccount,
  type EndReason,
} from "../lib/last-account.js";
import { useGo } from "../lib/links.js";
import {
  setStartedSignIn,
  startedSignIn,
  useOtherTabs,
  useSession,
} from "../lib/session.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import { t } from "../strings/index.js";
import { useAccount } from "./account-menu.js";
import { LoginPage } from "./login-page.js";

/**
 * Shows the login page in place of the app once the session ended (04
 * "Expiry", 12 §5.12). The URL stays, so signing in again opens the same page.
 * After an expiry the open app stays mounted, hidden and with its effects
 * stopped: a half-typed text or an open dialog is there again after a sign-in
 * that didn't leave the page.
 */
export function SessionGate(props: { children: ReactNode }) {
  useOtherTabs();
  const session = useSession();
  const account = useLastAccount();
  // What shows stays until Renown has answered: the login page during a
  // sign-in from it, the app while it starts.
  const [lastEnded, setLastEnded] = useState<EndReason>();
  let ended = session.kind === "ended" ? session.reason : undefined;
  if (session.kind === "resolving") ended = lastEnded;
  if (ended !== lastEnded) setLastEnded(ended);
  const open = !ended && session.kind !== "switched";
  const [keepsApp, setKeepsApp] = useState(open);
  const keeps = open || (keepsApp && ended === "expired");
  if (keeps !== keepsApp) setKeepsApp(keeps);

  return (
    <>
      {keeps && (
        <Activity mode={ended ? "hidden" : "visible"}>
          {props.children}
        </Activity>
      )}
      {ended && <LoginPage reason={ended} account={account} />}
      {open && <SignedInAgain />}
      {session.kind === "switched" && <OtherAccount />}
    </>
  );
}

/**
 * Finishes a sign-in from the login page: loads the page again when it had
 * failed for want of a session, and says that the person is back.
 */
function SignedInAgain() {
  const router = useRouter();
  const signedIn = useUser() !== undefined;
  useEffect(() => {
    const reason = startedSignIn();
    if (!signedIn || !reason) return;
    setStartedSignIn(undefined);
    if (router.state.matches.some((match) => match.status !== "success"))
      void router.invalidate();
    toast.success(
      t(reason === "expired" ? "login.backAgain" : "login.signedIn"),
    );
  }, [signedIn, router]);
  return null;
}

/** The first run knows what another account may do here (04 "First run"). */
function OtherAccount() {
  const go = useGo();
  useEffect(() => {
    setStartedSignIn(undefined);
    forgetAccount();
    go("/onboarding", { replace: true });
  }, [go]);
  return null;
}

/** Keeps what the login page shows up to date while signed in. Renders in the shell, which knows the name and the workspace. */
export function RememberAccount() {
  const account = useAccount();
  const expiresAt = useUser()?.credential?.expirationDate;
  const workspace = useOptionalWorkspace()?.workspace.state.global.name;
  const address = account?.address;
  const name =
    account && account.name !== account.short ? account.name : undefined;
  useEffect(() => {
    if (address) rememberAccount({ address, name, workspace, expiresAt });
  }, [address, name, workspace, expiresAt]);
  return null;
}
