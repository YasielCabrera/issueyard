import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import { LoaderCircle, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { compareVersions } from "../../../packages/agent-client/src/version.js";
import { Button } from "../../components/ui/button.js";
import { CLIENT_VERSION } from "../../lib/client-gate.js";
import { chooseHome, chosenHome } from "../../lib/home-store.js";
import { graphqlIndexApi, type IndexApi } from "../../lib/index-api.js";
import { EmptyState } from "../../shell/empty-state.js";
import { t } from "../../strings/index.js";
import { AccountStep, type AttachDrive } from "./account-step.js";

/**
 * The account step for the home the user chose on the first page (04 "First
 * run", step 5): `serverInfo` on the typed URL first, refusing a home whose
 * `minimumClientVersion` is above this build's, then the account on that
 * home. Without a choice the account lives on `fallback`, the Switchboard
 * this Connect talks to.
 */
export function HomeAccountStep(props: {
  fallback: string;
  /** Replaces the typed home's client, for tests. */
  apiFor?: (origin: string) => IndexApi;
  attach?: AttachDrive;
}) {
  const { apiFor } = props;
  const [chosen] = useState(chosenHome);
  const [state, setState] = useState<
    | { kind: "checking" }
    | { kind: "tooOld"; minimum: string }
    | { kind: "unreachable" }
    | { kind: "ready"; api: IndexApi }
  >({ kind: "checking" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!chosen) return;
    let current = true;
    const api = (
      apiFor ??
      ((origin) =>
        graphqlIndexApi({ origin, token: ambientRenownTokenProvider }))
    )(new URL(chosen).origin);
    void api.serverInfo().then(
      (info) => {
        if (!current) return;
        setState(
          compareVersions(CLIENT_VERSION, info.minimumClientVersion) < 0
            ? { kind: "tooOld", minimum: info.minimumClientVersion }
            : { kind: "ready", api },
        );
      },
      () => current && setState({ kind: "unreachable" }),
    );
    return () => {
      current = false;
    };
  }, [chosen, attempt, apiFor]);

  if (!chosen)
    return <AccountStep origin={props.fallback} attach={props.attach} />;
  if (state.kind === "checking")
    return (
      <p
        role="status"
        className="flex items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <LoaderCircle aria-hidden className="size-4 animate-spin" />
        {t("onboarding.home.checking")}
      </p>
    );
  if (state.kind === "tooOld")
    return (
      <EmptyState
        art="locked"
        size="md"
        title={t("onboarding.home.tooOld.title")}
        description={t("onboarding.home.tooOld.body", {
          minimum: state.minimum,
          current: CLIENT_VERSION,
        })}
        action={<ChooseAnother />}
      />
    );
  if (state.kind === "unreachable")
    return (
      <EmptyState
        art="offline"
        size="md"
        title={t("onboarding.account.failed.title")}
        description={t("error.network")}
        action={
          <div className="flex gap-2">
            <Button
              onClick={() => {
                setState({ kind: "checking" });
                setAttempt((n) => n + 1);
              }}
            >
              <RotateCw aria-hidden />
              {t("onboarding.retry")}
            </Button>
            <ChooseAnother />
          </div>
        }
      />
    );
  return (
    <AccountStep
      origin={new URL(chosen).origin}
      api={state.api}
      attach={props.attach}
    />
  );
}

/** Forgets the chosen home and goes back to the first page. */
function ChooseAnother() {
  return (
    <Button
      variant="outline"
      onClick={() => {
        chooseHome(undefined);
        location.assign("/onboarding");
      }}
    >
      {t("onboarding.home.change")}
    </Button>
  );
}
