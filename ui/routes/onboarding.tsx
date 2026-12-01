import {
  ambientRenownTokenProvider,
  desktopShell,
  logout,
  useDefaultDrivesUrl,
  useRenownAuthAsync,
  useRenownUrl,
  useTheme,
} from "@powerhousedao/reactor-browser";
import { createFileRoute } from "@tanstack/react-router";
import {
  Building2,
  Check,
  KeyRound,
  Laptop,
  LoaderCircle,
  RotateCw,
  ShieldAlert,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "../components/ui/button.js";
import {
  canReach,
  claimedHere,
  claimInstall,
  delegatedHere,
  hostKey,
  rememberClaim,
  rememberDelegation,
  localSwitchboardOrigin,
  type ClaimResult,
  type HostKeyResult,
} from "../lib/first-run.js";
import { shortAddress } from "../shell/account-menu.js";
import { CredentialBanner } from "../shell/credential-banner.js";
import { EmptyState } from "../shell/empty-state.js";
import { t } from "../strings/index.js";

// The first run (04 "First run", 12 §5.10), a full page without the shell:
// the connection check, sign-in with Renown, then on a desktop the install
// claim and the delegation of the local Switchboard's key (15 "Desktop
// bootstrap", steps 6 and 8). M0 ends on a placeholder; M1 puts the account
// and the first workspace after them (see AccountStep).
export const Route = createFileRoute("/onboarding")({
  component: Onboarding,
});

function Onboarding() {
  useTheme();
  const auth = useRenownAuthAsync();
  const switchboard = localSwitchboardOrigin(useDefaultDrivesUrl());
  let step: ReactNode;
  if (auth.state === "resolving") {
    step = <Progress label={t("onboarding.signingIn")} />;
  } else if (auth.state === "unauthenticated") {
    step = <SignInStep onSignIn={() => auth.login()} />;
  } else if (switchboard && auth.address) {
    step = <ClaimStep switchboard={switchboard} address={auth.address} />;
  } else {
    step = <AccountStep />;
  }
  return (
    <main className="flex min-h-svh flex-col bg-background text-foreground">
      {auth.state === "authenticated" && <CredentialBanner />}
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="w-full max-w-md">
          <p className="mb-6 text-center text-sm font-semibold">
            {t("app.name")}
          </p>
          {step}
        </div>
      </div>
    </main>
  );
}

function Progress(props: { label: string }) {
  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <LoaderCircle aria-hidden className="size-4 animate-spin" />
      {props.label}
    </p>
  );
}

/**
 * Sign-in needs Renown once. A first run that can't reach it offers nothing
 * but Retry, and creates nothing.
 */
function SignInStep(props: { onSignIn: () => void }) {
  const renownUrl = useRenownUrl();
  const [reach, setReach] = useState<"checking" | "online" | "offline">(
    "checking",
  );
  const probe = useCallback(() => {
    setReach("checking");
    const online = renownUrl ? canReach(renownUrl) : Promise.resolve(false);
    void online.then((ok) => setReach(ok ? "online" : "offline"));
  }, [renownUrl]);
  useEffect(probe, [probe]);

  if (reach === "checking")
    return <Progress label={t("onboarding.checking")} />;
  if (reach === "offline") {
    return (
      <EmptyState
        icon={WifiOff}
        title={t("onboarding.offline.title")}
        description={t("onboarding.offline.body")}
        action={
          <Button onClick={probe}>
            <RotateCw aria-hidden />
            {t("onboarding.retry")}
          </Button>
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-xs text-muted-foreground">
          {t("onboarding.where.label")}
        </legend>
        {/* The home Switchboard tile joins this one in M8 (12 §5.10). */}
        <label className="flex cursor-default gap-3 rounded-xl bg-card p-4 elevation-tile">
          <input
            type="radio"
            name="home"
            value="device"
            checked
            readOnly
            className="sr-only"
          />
          <Laptop aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="flex flex-1 flex-col gap-1">
            <span className="text-sm font-medium">
              {t("onboarding.where.thisDevice")}
            </span>
            <span className="text-xs text-muted-foreground">
              {t("onboarding.where.thisDevice.body")}
            </span>
          </span>
          <Check aria-hidden className="size-4 shrink-0 text-primary" />
        </label>
      </fieldset>
      <Button size="lg" className="w-full" onClick={props.onSignIn}>
        {t("onboarding.signIn")}
      </Button>
    </div>
  );
}

/**
 * Makes the signed-in address the local Switchboard's admin, once per
 * browser: a later start, possibly offline, goes straight on.
 */
function ClaimStep(props: { switchboard: string; address: string }) {
  const { switchboard, address } = props;
  const [result, setResult] = useState<ClaimResult | undefined>(() =>
    claimedHere(switchboard, address) ? { kind: "claimed" } : undefined,
  );
  const [attempt, setAttempt] = useState(0);
  const settled = result?.kind === "claimed";
  useEffect(() => {
    if (settled) return;
    let current = true;
    void (async () => {
      const token = await ambientRenownTokenProvider();
      const outcome = token
        ? await claimInstall(switchboard, token)
        : ({ kind: "failed", reason: "no token" } as const);
      if (outcome.kind === "claimed") rememberClaim(switchboard, address);
      if (current) setResult(outcome);
    })();
    return () => {
      current = false;
    };
  }, [switchboard, address, attempt, settled]);

  if (!result) return <Progress label={t("onboarding.claiming")} />;
  switch (result.kind) {
    case "claimed":
      return <HostKeyStep switchboard={switchboard} address={address} />;
    case "restart":
      return (
        <EmptyState
          icon={RotateCw}
          title={t("onboarding.restart.title")}
          description={t("onboarding.restart.body")}
        />
      );
    case "taken":
      return (
        <EmptyState
          icon={ShieldAlert}
          title={t("onboarding.taken.title", {
            owner: result.owner ? shortAddress(result.owner) : "?",
          })}
          description={t("onboarding.taken.body")}
          action={
            <Button variant="outline" onClick={() => void logout()}>
              {t("account.signOut")}
            </Button>
          }
        />
      );
    case "failed":
      return (
        <EmptyState
          icon={ShieldAlert}
          title={t("onboarding.claimFailed.title")}
          description={t("onboarding.claimFailed.body", {
            reason: result.reason,
          })}
          action={
            <Button
              onClick={() => {
                setResult(undefined);
                setAttempt((n) => n + 1);
              }}
            >
              {t("onboarding.retry")}
            </Button>
          }
        />
      );
  }
}

const HOST_KEY_POLL_MS = 2000;

/**
 * Gets the local Switchboard's own key delegated to the signed-in address,
 * so what it signs as the bot reaches Connect. The Switchboard starts a
 * Renown console session, the same one `ph login` opens; the user approves
 * it with their wallet in a new tab while this step polls. Once per
 * browser, like the claim.
 */
function HostKeyStep(props: { switchboard: string; address: string }) {
  const { switchboard, address } = props;
  const [result, setResult] = useState<HostKeyResult | undefined>(() =>
    delegatedHere(switchboard, address) ? { kind: "delegated" } : undefined,
  );
  const [attempt, setAttempt] = useState(0);
  const settled = result?.kind === "delegated";
  useEffect(() => {
    if (settled) return;
    let current = true;
    void (async () => {
      let action: "status" | "start" | "restart" =
        attempt > 0 ? "restart" : "status";
      while (current) {
        const token = await ambientRenownTokenProvider();
        const outcome: HostKeyResult = token
          ? await hostKey(switchboard, token, action)
          : { kind: "failed", reason: "no token" };
        if (outcome.kind === "none" && action === "status") {
          action = "start";
          continue;
        }
        if (!current) return;
        if (outcome.kind === "delegated") {
          rememberDelegation(switchboard, address);
        }
        setResult(outcome);
        if (outcome.kind !== "pending") return;
        action = "status";
        await new Promise((resolve) => setTimeout(resolve, HOST_KEY_POLL_MS));
      }
    })();
    return () => {
      current = false;
    };
  }, [switchboard, address, attempt, settled]);
  const again = () => {
    setResult(undefined);
    setAttempt((n) => n + 1);
  };
  const tryAgain = (
    <Button onClick={again}>
      <RotateCw aria-hidden />
      {t("onboarding.hostKey.tryAgain")}
    </Button>
  );

  if (!result) return <Progress label={t("onboarding.hostKey.checking")} />;
  switch (result.kind) {
    case "delegated":
      return <AccountStep />;
    case "pending":
      return (
        <div className="flex flex-col items-center gap-4 text-center">
          <KeyRound aria-hidden className="size-8 text-muted-foreground" />
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">
              {t("onboarding.hostKey.title")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("onboarding.hostKey.body", { address: shortAddress(address) })}
            </p>
          </div>
          <Button asChild size="lg" className="w-full">
            <a
              href={result.approveUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                const shell = desktopShell();
                if (!shell) return;
                event.preventDefault();
                void shell.openExternal(result.approveUrl);
              }}
            >
              {t("onboarding.hostKey.approve")}
            </a>
          </Button>
          <Progress label={t("onboarding.hostKey.waiting")} />
          <Button variant="ghost" size="sm" onClick={again}>
            {t("onboarding.hostKey.startOver")}
          </Button>
        </div>
      );
    case "unfinished":
      if (result.reason === "wrong-address") {
        return (
          <EmptyState
            icon={ShieldAlert}
            title={t("onboarding.hostKey.wrongAddress.title")}
            description={t("onboarding.hostKey.wrongAddress.body", {
              other: result.address ? shortAddress(result.address) : "?",
              address: shortAddress(address),
            })}
            action={tryAgain}
          />
        );
      }
      if (result.reason === "timed-out") {
        return (
          <EmptyState
            icon={RotateCw}
            title={t("onboarding.hostKey.timedOut.title")}
            description={t("onboarding.hostKey.timedOut.body")}
            action={tryAgain}
          />
        );
      }
      break;
    case "none":
    case "failed":
      break;
  }
  return (
    <EmptyState
      icon={ShieldAlert}
      title={t("onboarding.hostKey.failed.title")}
      description={t("onboarding.hostKey.failed.body", {
        reason: result.kind === "failed" ? result.reason : result.kind,
      })}
      action={tryAgain}
    />
  );
}

/**
 * The M1 seam. M1 calls `createAccount` on the local Switchboard here (04
 * "First run", step 4), then shows the create-workspace page to an account
 * with no membership (step 7). M0 has neither, so it shows the placeholder
 * of 12 §4.2.
 */
function AccountStep() {
  return (
    <EmptyState
      icon={Building2}
      title={t("onboarding.noWorkspace.title")}
      description={t("onboarding.noWorkspace.body")}
    />
  );
}
