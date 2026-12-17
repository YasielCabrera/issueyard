import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
  useUser,
} from "@powerhousedao/reactor-browser";
import { KeyRound } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { RenownDialog } from "../components/renown-dialog.js";
import { Button } from "../components/ui/button.js";
import { explained } from "../lib/errors.js";
import { localSwitchboardOrigin } from "../lib/first-run.js";
import {
  approveHostKey,
  useHostKeyLapse,
  type RenownPage,
} from "../lib/host-key.js";
import { openPage } from "../lib/open-page.js";
import { t } from "../strings/index.js";

/**
 * Asks the owner of a desktop to approve its Switchboard's own key once that
 * ran out (15 "Desktop bootstrap", step 8): a dialog when they open the app
 * or sign in, and a banner after Later or when it runs out as they work. The
 * banner takes the place of `children`, the less urgent one (12 §4.4).
 */
export function HostKeyNotice(props: { children: ReactNode }) {
  const origin = localSwitchboardOrigin(useDefaultDrivesUrl());
  const credential = useUser()?.credential;
  const lapse = useHostKeyLapse(
    origin,
    ambientRenownTokenProvider,
    credential?.id,
  );
  if (!origin || !lapse) return props.children;
  return (
    <Lapsed origin={origin} askNow={lapse.atStart}>
      {props.children}
    </Lapsed>
  );
}

function Lapsed(props: {
  origin: string;
  askNow: boolean;
  children: ReactNode;
}) {
  const [asking, setAsking] = useState(props.askNow);
  if (asking)
    return (
      <>
        {props.children}
        <HostKeyDialog origin={props.origin} onClose={() => setAsking(false)} />
      </>
    );
  return (
    <div
      role="status"
      className="flex min-h-9 items-center gap-2 bg-muted px-4 text-xs"
    >
      <KeyRound aria-hidden className="size-3.5 shrink-0 text-warning" />
      <span className="flex-1">{t("hostKey.banner")}</span>
      <Button variant="ghost" size="sm" onClick={() => setAsking(true)}>
        {t("hostKey.bannerAction")}
      </Button>
    </div>
  );
}

type Step =
  | { kind: "asking" }
  | { kind: "waiting"; page?: RenownPage }
  | { kind: "failed"; failure: ReturnType<typeof explained> };

function HostKeyDialog(props: { origin: string; onClose: () => void }) {
  const [step, setStep] = useState<Step>({ kind: "asking" });
  const attempt = useRef<AbortController>(undefined);
  useEffect(() => () => attempt.current?.abort(), []);

  const approve = async () => {
    const { signal } = (attempt.current = new AbortController());
    setStep({ kind: "waiting" });
    try {
      await approveHostKey(
        {
          origin: props.origin,
          token: ambientRenownTokenProvider,
          openWindow: openPage,
        },
        { signal, onPage: (page) => setStep({ kind: "waiting", page }) },
      );
      toast(t("hostKey.approved"));
    } catch (error) {
      if (signal.aborted) return;
      setStep({
        kind: "failed",
        failure: explained(error, t("hostKey.failed.text")),
      });
    }
  };

  const waiting = step.kind === "waiting";
  return (
    <RenownDialog
      title={t("hostKey.title")}
      text={
        step.kind === "failed"
          ? undefined
          : step.kind === "asking"
            ? t("hostKey.body")
            : step.page
              ? t("hostKey.inRenown")
              : t("hostKey.starting")
      }
      waiting={waiting}
      page={waiting ? step.page : undefined}
      failure={
        step.kind === "failed"
          ? { title: t("hostKey.failed"), ...step.failure }
          : undefined
      }
      close={t("hostKey.later")}
      onClose={props.onClose}
      action={
        !waiting && (
          <Button type="button" onClick={() => void approve()}>
            {step.kind === "failed"
              ? t("settings.agents.tryAgain")
              : t("onboarding.hostKey.approve")}
          </Button>
        )
      }
    />
  );
}
