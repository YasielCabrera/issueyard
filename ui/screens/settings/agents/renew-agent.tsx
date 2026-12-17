import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { RenownDialog } from "../../../components/renown-dialog.js";
import { Button } from "../../../components/ui/button.js";
import { explained } from "../../../lib/errors.js";
import type { RenownPage } from "../../../lib/host-key.js";
import { formatDate, t } from "../../../strings/index.js";
import { DEFAULT_KEY_DAYS, type AgentsApi, type MyAgent } from "./api.js";
import { approveAgent } from "./approve-agent.js";

type Step =
  | { kind: "working" }
  | { kind: "renown"; page: RenownPage }
  | { kind: "done" }
  | { kind: "failed"; failure: ReturnType<typeof explained> };

/**
 * Renews an agent's key (10 "Expiry and revocation"). Opening it starts the
 * renewal and Renown's page, and the member's approval there finishes it.
 * Closing it before that stops the renewal.
 */
export function RenewAgentDialog(props: {
  api: AgentsApi;
  agent: MyAgent;
  now: Date;
  /** Loads the agents again, so `agent` has its new expiry. */
  onRenewed: () => Promise<void>;
  onClose: () => void;
}) {
  const { api, agent, onRenewed } = props;
  const { id, appKey } = agent;
  const [step, setStep] = useState<Step>({ kind: "working" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const stop = new AbortController();
    const { signal } = stop;
    const live = () => !signal.aborted;
    let pairingId: string | undefined;
    const settle = () => {
      const open = pairingId;
      pairingId = undefined;
      if (open) void api.reject(open).catch(() => undefined);
    };
    const renew = async () => {
      pairingId = (await api.open({ agentId: id })).pairingId;
      if (!live()) return settle();
      await approveAgent(
        api,
        {
          pairingId,
          did: appKey,
          days: DEFAULT_KEY_DAYS,
          fingerprint: appKey.slice(-8),
        },
        {
          signal,
          onPage: (page) => {
            if (live()) setStep({ kind: "renown", page });
          },
        },
      );
      pairingId = undefined;
      await onRenewed();
      if (live()) setStep({ kind: "done" });
    };
    renew().catch((error: unknown) => {
      settle();
      if (live())
        setStep({
          kind: "failed",
          failure: explained(error, t("settings.agents.renewFailed.text")),
        });
    });
    return () => {
      stop.abort();
      settle();
    };
  }, [api, id, appKey, onRenewed, attempt]);

  const text = () => {
    switch (step.kind) {
      case "working":
        return t("settings.agents.renewStarting");
      case "renown":
        return step.page.key === "server"
          ? t("settings.agents.renewServer")
          : t("settings.agents.renewInRenown");
      case "done":
        return agent.expiresAt
          ? t("settings.agents.renewedUntil", {
              when: formatDate(agent.expiresAt, props.now),
            })
          : t("settings.agents.approved", { label: agent.label });
      case "failed":
        return undefined;
    }
  };
  return (
    <RenownDialog
      title={t("settings.agents.renewTitle", { label: agent.label })}
      text={text()}
      waiting={step.kind === "working" || step.kind === "renown"}
      page={step.kind === "renown" ? step.page : undefined}
      failure={
        step.kind === "failed"
          ? { title: t("settings.agents.renewFailed"), ...step.failure }
          : undefined
      }
      close={step.kind === "done" ? undefined : t("settings.agents.cancel")}
      onClose={props.onClose}
      action={
        step.kind === "done" ? (
          <Button type="button" onClick={props.onClose}>
            {t("settings.agents.renewDone")}
          </Button>
        ) : step.kind === "failed" ? (
          <Button
            type="button"
            onClick={() => {
              setStep({ kind: "working" });
              setAttempt((n) => n + 1);
            }}
          >
            <RefreshCw aria-hidden />
            {t("settings.agents.tryAgain")}
          </Button>
        ) : undefined
      }
    />
  );
}
