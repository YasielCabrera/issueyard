import {
  ambientRenownTokenProvider,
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
  rememberClaim,
  localSwitchboardOrigin,
  type ClaimResult,
} from "../lib/first-run.js";
import { shortAddress } from "../shell/account-menu.js";
import { CredentialBanner } from "../shell/credential-banner.js";
import { EmptyState } from "../shell/empty-state.js";
import { t } from "../strings/index.js";

// The first run (04 "First run", 12 §5.10), a full page without the shell:
// the connection check, sign-in with Renown, then on a desktop the install
// claim (15 "Desktop bootstrap", step 6). M0 ends on a placeholder; M1 puts
// the account and the first workspace after the claim (see AccountStep).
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
      return <AccountStep />;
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
