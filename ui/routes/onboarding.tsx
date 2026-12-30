import {
  ambientRenownTokenProvider,
  desktopShell,
  useDefaultDrivesUrl,
  useRenownAuthAsync,
  useRenownUrl,
  useTheme,
} from "@powerhousedao/reactor-browser";
import { createFileRoute } from "@tanstack/react-router";
import { Check, Laptop, LoaderCircle, RotateCw } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CopyButton } from "../components/copy-button.js";
import { failureReport } from "../components/failure.js";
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
import { shortAddress } from "../lib/short-address.js";
import { SceneryPage } from "../shell/art.js";
import { BrandMark } from "../shell/brand.js";
import { CredentialBanner } from "../shell/credential-banner.js";
import { EmptyState } from "../shell/empty-state.js";
import {
  HomeChoice,
  homeSelectionReady,
  type HomeSelection,
} from "../screens/onboarding/home-choice.js";
import { HomeAccountStep } from "../screens/onboarding/home-account-step.js";
import { setupFailure } from "../embedded/organization-picker.js";
import { checkConnection } from "../lib/connection-link.js";
import { openFirst } from "../lib/links.js";
import { chooseHome } from "../lib/home-store.js";
import { useHostedHome } from "../lib/hosted-home.js";
import { t } from "../strings/index.js";
import { signOut } from "../lib/sign-in.js";
import { SignInNoticeProvider } from "../lib/sign-in-notice.js";
import { letFirstRunOwnSignIn } from "../lib/sign-in-refusal.js";

letFirstRunOwnSignIn();

// The first run (04 "First run", 12 §5.10), a full page without the shell:
// the connection check, sign-in with Renown, then on a desktop the install
// claim and the delegation of the local Switchboard's key (15 "Desktop
// bootstrap", steps 6 and 8), then the account and the first workspace.
export const Route = createFileRoute("/onboarding")({
  component: Onboarding,
});

function Onboarding() {
  useTheme();
  const auth = useRenownAuthAsync();
  const drivesUrl = useDefaultDrivesUrl();
  const switchboard = localSwitchboardOrigin(drivesUrl);
  const hosted = useHostedHome(!switchboard);
  const home = switchboard ?? hosted.origin;
  let step: ReactNode;
  if (auth.state === "resolving" || hosted.loading) {
    step = <Progress label={t("onboarding.signingIn")} />;
  } else if (hosted.failed && !home) {
    step = (
      <div role="alert">
        <p>{t("onboarding.home.unavailable")}</p>
        <Button onClick={() => location.reload()}>
          {t("onboarding.retry")}
        </Button>
      </div>
    );
  } else if (auth.state === "unauthenticated") {
    step = (
      <SignInStep
        hasLocal={switchboard !== undefined}
        initialHome={home}
        onSignIn={() => auth.login()}
      />
    );
  } else if (switchboard && auth.address) {
    step = <ClaimStep switchboard={switchboard} address={auth.address} />;
  } else {
    step = home ? <HomeAccountStep fallback={home} /> : <MissingHome />;
  }
  return (
    <SceneryPage
      banner={
        auth.state === "authenticated" && (
          <SignInNoticeProvider>
            <CredentialBanner />
          </SignInNoticeProvider>
        )
      }
    >
      <BrandMark />
      {step}
    </SceneryPage>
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
function MissingHome() {
  const [selection, setSelection] = useState<HomeSelection>({
    kind: "home",
    url: "",
  });
  return (
    <>
      <HomeChoice hasLocal={false} value={selection} onChange={setSelection} />
      <Button
        disabled={!homeSelectionReady(selection)}
        onClick={() => {
          if (selection.kind === "home") {
            chooseHome(new URL(selection.url).origin);
            location.reload();
          }
        }}
      >
        {t("onboarding.retry")}
      </Button>
    </>
  );
}

function SignInStep(props: {
  hasLocal: boolean;
  initialHome?: string;
  onSignIn: () => void;
}) {
  const [selection, setSelection] = useState<HomeSelection>(
    props.hasLocal
      ? { kind: "device" }
      : { kind: "home", url: props.initialHome ?? "" },
  );
  const [failure, setFailure] = useState<string>();
  const [checking, setChecking] = useState(false);
  const start = async () => {
    const link = selection.kind === "home" ? selection.link : undefined;
    setChecking(true);
    try {
      if (link) await checkConnection(link);
    } catch (error) {
      setFailure(setupFailure(error).text);
      return;
    } finally {
      setChecking(false);
    }
    chooseHome(
      selection.kind === "home" ? new URL(selection.url).origin : undefined,
    );
    openFirst(link?.driveId);
    props.onSignIn();
  };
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
        art="offline"
        size="md"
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
      <HomeChoice
        hasLocal={props.hasLocal}
        value={selection}
        onChange={(value) => {
          setSelection(value);
          setFailure(undefined);
        }}
      />
      {failure && (
        <p role="alert" className="text-xs text-destructive-text">
          {failure}
        </p>
      )}
      <Button
        size="lg"
        className="w-full"
        disabled={checking || !homeSelectionReady(selection)}
        onClick={() => void start()}
      >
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
          art="error"
          size="md"
          title={t("onboarding.restart.title")}
          description={t("onboarding.restart.body")}
        />
      );
    case "taken":
      return (
        <EmptyState
          art="locked"
          size="md"
          title={t("onboarding.taken.title", {
            owner: result.owner ? shortAddress(result.owner) : "?",
          })}
          description={t("onboarding.taken.body")}
          action={
            <Button variant="outline" onClick={() => void signOut()}>
              {t("account.signOut")}
            </Button>
          }
        />
      );
    case "failed":
      return (
        <EmptyState
          art="error"
          size="md"
          title={t("onboarding.claimFailed.title")}
          description={t("onboarding.claimFailed.body")}
          action={
            <SetupFailed reason={result.reason}>
              <Button
                onClick={() => {
                  setResult(undefined);
                  setAttempt((n) => n + 1);
                }}
              >
                {t("onboarding.retry")}
              </Button>
            </SetupFailed>
          }
        />
      );
  }
}

/** The way on from a failed step, and its raw reason to copy (12 §4.8). */
function SetupFailed(props: { reason: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2">
      {props.children}
      <CopyButton
        variant="ghost"
        size="sm"
        className="text-xs text-muted-foreground"
        value={failureReport([[t("failure.error"), props.reason]])}
        label={t("failure.copy")}
      />
    </div>
  );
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
    delegatedHere(switchboard, address)
      ? { kind: "delegated", expiresAt: undefined }
      : undefined,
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
      return <HomeAccountStep fallback={switchboard} />;
    case "pending":
      return (
        <div className="flex flex-col items-center gap-4 text-center">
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
            art="locked"
            size="md"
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
            art="error"
            size="md"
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
      art="error"
      size="md"
      title={t("onboarding.hostKey.failed.title")}
      description={t("onboarding.hostKey.failed.body")}
      action={
        <SetupFailed
          reason={result.kind === "failed" ? result.reason : result.kind}
        >
          {tryAgain}
        </SetupFailed>
      }
    />
  );
}
