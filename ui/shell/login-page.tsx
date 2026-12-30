import {
  desktopShell,
  useDefaultDrivesUrl,
  useRenown,
  useRenownUrl,
  useTheme,
} from "@powerhousedao/reactor-browser";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeft, KeyRound, LoaderCircle, RotateCw } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Identicon } from "../components/identicon.js";
import { ScanConnection } from "../components/scan-connection.js";
import { setupFailure } from "../embedded/organization-picker.js";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";
import { Label } from "../components/ui/label.js";
import {
  checkConnection,
  type ConnectionLink,
} from "../lib/connection-link.js";
import { openFirst } from "../lib/links.js";
import { canReach, localSwitchboardOrigin } from "../lib/first-run.js";
import { chooseHome, isHomeUrl } from "../lib/home-store.js";
import {
  forgetAccount,
  type EndReason,
  type LastAccount,
} from "../lib/last-account.js";
import { setStartedSignIn, startedSignIn } from "../lib/session.js";
import {
  cancelSignIn,
  reopenSignInPage,
  signInWithRenown,
} from "../lib/sign-in.js";
import { t } from "../strings/index.js";
import { SceneryPage } from "./art.js";
import { BrandMark } from "./brand.js";

type Step =
  | { kind: "ready"; unfinished: boolean }
  /** The desktop waits for the person to finish in their browser. */
  | { kind: "waiting" }
  /** This tab is on its way to Renown. */
  | { kind: "leaving" };

/** How long Renown may take to open before the button comes back. */
const LEAVING_MS = 10_000;

type Connection = "unknown" | "online" | "offline" | "retrying";

/**
 * The page in place of the app once the session ended (12 §5.12): why, whose
 * session it was, and the way back in.
 */
export function LoginPage(props: {
  reason: EndReason;
  account: LastAccount | undefined;
}) {
  useTheme();
  const [other, setOther] = useState(false);
  return (
    <SceneryPage>
      <div data-slot="login-page" className="animate-in fade-in duration-200">
        {other ? (
          <OtherAccountForm onBack={() => setOther(false)} />
        ) : (
          <SignInAgain {...props} onOther={() => setOther(true)} />
        )}
      </div>
    </SceneryPage>
  );
}

function SignInAgain(props: {
  reason: EndReason;
  account: LastAccount | undefined;
  onOther: () => void;
}) {
  const { reason, account } = props;
  // A browser comes back from Renown without a user when the sign-in there
  // was left unfinished.
  const [step, setStep] = useState<Step>(() => ({
    kind: "ready",
    unfinished: startedSignIn() !== undefined,
  }));
  const { connection, retry } = useConnection();
  const renownReady = useRenown() !== undefined;
  const ownInstall =
    localSwitchboardOrigin(useDefaultDrivesUrl()) !== undefined;

  useEffect(() => {
    setStartedSignIn(undefined);
    // Back from Renown can restore this page as it was left.
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setStartedSignIn(undefined);
      setStep({ kind: "ready", unfinished: true });
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // Esc or Stop ends the trip to Renown without an event.
  const leaving = step.kind === "leaving";
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(
      () => setStep({ kind: "ready", unfinished: false }),
      LEAVING_MS,
    );
    return () => clearTimeout(timer);
  }, [leaving]);

  const signIn = async () => {
    setStartedSignIn(reason);
    setStep({ kind: desktopShell() ? "waiting" : "leaving" });
    const outcome = await signInWithRenown({ sessionEnded: true });
    if (outcome === "redirected" || outcome === "renewed") return;
    setStartedSignIn(undefined);
    setStep({ kind: "ready", unfinished: outcome !== "canceled" });
  };

  const offline = connection === "offline" || connection === "retrying";
  const copy = copyFor(step, offline, reason);
  let actions: ReactNode;
  if (step.kind === "waiting") {
    actions = (
      <>
        <Button
          size="lg"
          variant="outline"
          className="w-full"
          onClick={reopenSignInPage}
        >
          {t("login.waiting.reopen")}
        </Button>
        <Button
          size="lg"
          variant="ghost"
          className="w-full"
          onClick={cancelSignIn}
        >
          {t("login.waiting.cancel")}
        </Button>
      </>
    );
  } else if (step.kind === "ready" && offline) {
    const retrying = connection === "retrying";
    actions = (
      <Button size="lg" className="w-full" disabled={retrying} onClick={retry}>
        {retrying ? (
          <LoaderCircle aria-hidden className="animate-spin" />
        ) : (
          <RotateCw aria-hidden />
        )}
        {t(retrying ? "onboarding.checking" : "onboarding.retry")}
      </Button>
    );
  } else if (step.kind === "ready") {
    actions = (
      <>
        <Button
          size="lg"
          className="w-full"
          disabled={!renownReady}
          onClick={() => void signIn()}
        >
          {t("onboarding.signIn")}
        </Button>
        {!ownInstall && (
          <Button variant="link" size="sm" onClick={props.onOther}>
            {t("login.other")}
          </Button>
        )}
      </>
    );
  }

  return (
    <>
      <BrandMark />
      <div className="flex flex-col gap-5">
        <div className="text-center">
          <Heading>{copy.title}</Heading>
          <p className="mt-1 text-sm text-balance text-muted-foreground">
            {copy.body}
          </p>
        </div>
        {account && (
          <AccountTile account={account} busy={step.kind !== "ready"} />
        )}
        {step.kind === "ready" && step.unfinished && !offline && (
          <p
            role="alert"
            className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-xs"
          >
            <KeyRound aria-hidden className="size-3.5 shrink-0 text-warning" />
            {t("login.unfinished")}
          </p>
        )}
        {actions && (
          <div className="flex flex-col items-center gap-2">{actions}</div>
        )}
      </div>
    </>
  );
}

function copyFor(step: Step, offline: boolean, reason: EndReason) {
  if (step.kind === "waiting")
    return { title: t("login.waiting.title"), body: t("login.waiting.body") };
  if (step.kind === "leaving")
    return { title: t("login.leaving.title"), body: t("login.leaving.body") };
  const expired = reason === "expired";
  if (offline)
    return {
      title: t("login.offline.title"),
      body: t(expired ? "login.offline.expired" : "login.offline.signedOut"),
    };
  return expired
    ? { title: t("login.expired.title"), body: t("login.expired.body") }
    : { title: t("login.signedOut.title"), body: t("login.signedOut.body") };
}

/** Whether Renown answers: asked when the page opens, on Retry, and when the network changes. */
function useConnection() {
  const renownUrl = useRenownUrl();
  const [connection, setConnection] = useState<Connection>("unknown");
  const latest = useRef(0);
  const probe = useCallback(async () => {
    if (!renownUrl) return;
    const asked = ++latest.current;
    const reached = await canReach(renownUrl);
    if (asked === latest.current) setConnection(reached ? "online" : "offline");
  }, [renownUrl]);
  useEffect(() => {
    const onChange = () => void probe();
    onChange();
    window.addEventListener("online", onChange);
    window.addEventListener("offline", onChange);
    return () => {
      latest.current += 1;
      window.removeEventListener("online", onChange);
      window.removeEventListener("offline", onChange);
    };
  }, [probe]);
  const retry = () => {
    setConnection("retrying");
    void probe();
  };
  return { connection, retry };
}

/** The page's heading. It takes the focus when the page or its step changes, so a screen reader says what happened. A layout effect leaves no moment with the focus in the hidden app. */
function Heading(props: { children: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => ref.current?.focus(), [props.children]);
  return (
    <h1 ref={ref} tabIndex={-1} className="text-lg font-semibold outline-none">
      {props.children}
    </h1>
  );
}

/** Whose session ended. An account recorded before its name loaded shows nothing: an address isn't a label (04 "Identity in the app"). */
function AccountTile(props: { account: LastAccount; busy: boolean }) {
  const { address, name, workspace } = props.account;
  if (!name) return null;
  return (
    <div className="flex items-center gap-3 rounded-xl bg-card p-3 elevation-tile">
      <Identicon seed={address} size={32} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{name}</p>
        {workspace && (
          <p className="truncate text-xs text-muted-foreground">{workspace}</p>
        )}
      </div>
      {props.busy && (
        <span role="status" aria-label={t("login.waiting.label")}>
          <LoaderCircle
            aria-hidden
            className="size-4 animate-spin text-muted-foreground"
          />
        </span>
      )}
    </div>
  );
}

/**
 * Signs in as someone else in a browser, whose accounts can live on different
 * homes. A desktop install belongs to one account (04 "First run").
 */
function OtherAccountForm(props: { onBack: () => void }) {
  const router = useRouter();
  const renownReady = useRenown() !== undefined;
  const [url, setUrl] = useState("");
  const [link, setLink] = useState<ConnectionLink>();
  const [failure, setFailure] = useState<string>();
  const invalid = url !== "" && !isHomeUrl(url);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!isHomeUrl(url)) return;
    try {
      if (link) await checkConnection(link);
    } catch (error) {
      setFailure(setupFailure(error).text);
      return;
    }
    chooseHome(new URL(url).origin);
    openFirst(link?.driveId);
    forgetAccount();
    // The first run takes a new account from here, so Renown returns to it.
    await router.navigate({ href: "/onboarding" });
    await signInWithRenown({ sessionEnded: true });
  };
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
      <div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ms-2 mb-3"
          onClick={props.onBack}
        >
          <ArrowLeft aria-hidden />
          {t("login.other.back")}
        </Button>
        <Heading>{t("login.other.title")}</Heading>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("login.other.body")}
        </p>
      </div>
      <ScanConnection
        onLink={(scanned) => {
          setUrl(scanned.origin);
          setLink(scanned);
          setFailure(undefined);
        }}
      />
      <div className="flex flex-col gap-1">
        <Label htmlFor="login-home" className="text-xs">
          {t("login.other.url")}
        </Label>
        <Input
          id="login-home"
          value={url}
          inputMode="url"
          spellCheck={false}
          placeholder={t("login.other.url.placeholder")}
          aria-invalid={invalid || undefined}
          onChange={(event) => {
            setUrl(event.target.value);
            setLink(undefined);
            setFailure(undefined);
          }}
        />
        {(invalid || failure) && (
          <p role="alert" className="text-xs text-destructive-text">
            {invalid ? t("onboarding.home.invalid") : failure}
          </p>
        )}
      </div>
      <Button
        type="submit"
        size="lg"
        className="w-full"
        disabled={!renownReady || !isHomeUrl(url)}
      >
        {t("onboarding.signIn")}
      </Button>
    </form>
  );
}
