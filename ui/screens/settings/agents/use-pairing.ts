import { useCallback, useEffect, useRef, useState } from "react";
import type { FailureDetail } from "../../../components/failure.js";
import type { AgentConnector } from "../../../lib/desktop-agents.js";
import {
  errorCodeOf,
  errorSentence,
  explained,
  rawError,
} from "../../../lib/errors.js";
import type { RenownPage } from "../../../lib/host-key.js";
import { formatDateTime, t } from "../../../strings/index.js";
import type {
  AgentGrant,
  AgentsApi,
  GrantableWorkspace,
  KeyDays,
} from "./api.js";
import { approveAgent } from "./approve-agent.js";
import { PairingEnded, PairingRun, requestOf } from "./pairing.js";

/** What to approve in Renown while an approval waits for it. */
export const approvingText = (key: RenownPage["key"]) =>
  t(
    key === "server"
      ? "settings.agents.approvingServer"
      : "settings.agents.approving",
  );

/**
 * Who starts the pairing: this app's own bridge (flow C), the member with a
 * new code (flow A), or the agent, whose code the member claims (flow B).
 */
export type How = "here" | "new" | "claim";

export type Problem = { text: string; details?: readonly FailureDetail[] };

export type Request = {
  kind: "request";
  pairingId: string;
  did: string;
  fingerprint: string;
  /** Why the fingerprint the member typed was refused. */
  refused?: string | undefined;
};

export type Step =
  | { kind: "where" }
  | { kind: "other" }
  | { kind: "code" }
  | { kind: "access"; how: How }
  /** `code` is null for a claimed pairing: the agent already has it. */
  | { kind: "waiting"; how: How; code: string | null }
  | Request
  | {
      kind: "approving";
      title: string;
      text: string;
      fingerprint?: string;
      page?: RenownPage;
      /** The agent is approved already, so there is nothing to cancel. */
      approved?: boolean;
    }
  | { kind: "done"; text: string }
  | {
      kind: "failed";
      title: string;
      problem: Problem;
      how: How;
      retry?: { label: string; run: () => void };
    };

/** The agent the member describes in the dialog. */
export type NewAgent = {
  label: string;
  grants: AgentGrant[];
  days: KeyDays;
  /** The code of the pairing to claim, for `claim`. */
  code: string | undefined;
};

const problemOf = (
  error: unknown,
  fallback = t("settings.agents.pairFailed.text"),
): Problem =>
  errorCodeOf(error as Error) === "NETWORK"
    ? { text: t("settings.agents.offline") }
    : explained(error, fallback);

/**
 * The steps of the Pair agent dialog and the one attempt to pair that runs
 * behind them. Leaving a step, or the dialog, before the approval stops the
 * attempt and rejects its pairing.
 */
export function usePairing(options: {
  api: AgentsApi;
  serverUrl: string | undefined;
  connector: AgentConnector | undefined;
  workspaces: GrantableWorkspace[];
  workspaceSlug: string | undefined;
  first: Step;
  onPaired: () => Promise<void>;
}) {
  const { api, serverUrl, connector, workspaces } = options;
  const [step, setStep] = useState<Step>(options.first);
  const [problem, setProblem] = useState<Problem>();
  const [starting, setStarting] = useState(false);
  const [offline, setOffline] = useState(false);

  const run = useRef<PairingRun>(undefined);
  const stop = useCallback(() => {
    run.current?.stop();
    run.current = undefined;
    setStarting(false);
    setOffline(false);
  }, []);
  useEffect(() => () => run.current?.stop(), []);
  function begin() {
    stop();
    setProblem(undefined);
    const started = new PairingRun(api);
    run.current = started;
    return started;
  }

  /** Flows A and B: a new code, or the agent's own, then its request. */
  async function pair(how: "new" | "claim", agent: NewAgent) {
    const current = begin();
    const { signal } = current;
    setStarting(true);
    try {
      let shown: string | null = null;
      let pairingId: string;
      if (how === "new")
        ({ pairingId, code: shown } = await api.open({ label: agent.label }));
      else
        ({ pairingId } = await api.claim({
          code: agent.code ?? "",
          label: agent.label,
        }));
      current.hold(pairingId);
      const request = await requestOf(api, pairingId, {
        signal,
        onOffline: setOffline,
        onWaiting: () => {
          setStarting(false);
          setStep({ kind: "waiting", how, code: shown });
        },
      });
      setStarting(false);
      setStep({ kind: "request", pairingId, ...request });
    } catch (error) {
      if (signal.aborted) return;
      stop();
      if (!(error instanceof PairingEnded)) {
        setProblem(problemOf(error));
        return setStep({ kind: "access", how });
      }
      setStep({
        kind: "failed",
        title: t("settings.agents.pairFailed"),
        how,
        problem: {
          text:
            how === "claim" && error.status === "expired"
              ? t("settings.agents.claimExpired")
              : error.message,
        },
        ...(how === "new"
          ? {
              retry: {
                label: t("settings.agents.newCode"),
                run: () => void pair("new", agent),
              },
            }
          : {}),
      });
    }
  }

  async function approve(
    request: Request,
    fingerprint: string,
    agent: NewAgent,
  ) {
    const current = run.current;
    if (!current) return;
    const { signal } = current;
    const approving = {
      kind: "approving",
      title: t("settings.agents.pairApproving"),
    } as const;
    setProblem(undefined);
    setStep({ ...approving, text: t("settings.agents.approveStarting") });
    try {
      await approveAgent(
        api,
        {
          pairingId: request.pairingId,
          did: request.did,
          days: agent.days,
          fingerprint,
          grants: agent.grants,
        },
        {
          signal,
          onPage: (page) =>
            setStep({ ...approving, text: approvingText(page.key), page }),
        },
      );
      current.approved();
      await options.onPaired();
      if (signal.aborted) return;
      setStep({
        kind: "done",
        text: t("settings.agents.approved", { label: agent.label }),
      });
    } catch (error) {
      if (signal.aborted) return;
      const refused = errorCodeOf(error as Error) === "FINGERPRINT_MISMATCH";
      setStep({
        ...request,
        refused: refused ? errorSentence("FINGERPRINT_MISMATCH") : undefined,
      });
      if (!refused) setProblem(problemOf(error));
    }
  }

  /**
   * Flow C: the shell runs the app's bridge with this pairing's code and
   * reads the fingerprint it printed, the pairing must be requested by that
   * key, and approveAgent checks it once more after Renown.
   */
  async function connect(agent: NewAgent) {
    if (!connector || !serverUrl) return;
    const { label, grants, days } = agent;
    const current = begin();
    const { signal } = current;
    const approving = {
      kind: "approving",
      title: t("settings.agents.pairConnecting"),
    } as const;
    setStep({ ...approving, text: t("settings.agents.connectStarting") });
    const slugs = grants.flatMap(
      (grant) =>
        workspaces.find((workspace) => workspace.id === grant.workspaceId)
          ?.slug ?? [],
    );
    const workspace =
      grants.length === 1
        ? undefined
        : (slugs.find((slug) => slug === options.workspaceSlug) ?? slugs[0]);
    /** The agent may act for the member, but Claude Code doesn't have it. */
    const notInstalled = (error: unknown) =>
      setStep({
        kind: "failed",
        title: t("settings.agents.installFailed"),
        how: "here",
        problem: {
          text: t("settings.agents.installFailed.text", { label }),
          details: [
            [t("failure.error"), rawError(error)],
            [t("failure.time"), formatDateTime(new Date())],
          ],
        },
      });
    let approved = false;
    try {
      const opened = await api.open({ label });
      current.hold(opened.pairingId);
      signal.throwIfAborted();
      const { id, fingerprint } = await connector.connectAgent({
        server: serverUrl,
        code: opened.code,
        client: "claude",
        ...(workspace ? { workspace } : {}),
      });
      const request = await requestOf(api, opened.pairingId, { signal });
      if (request.fingerprint !== fingerprint)
        throw new Error(t("settings.agents.otherKey"));
      await approveAgent(
        api,
        {
          pairingId: opened.pairingId,
          did: request.did,
          days,
          fingerprint,
          grants,
        },
        {
          signal,
          onPage: (page) =>
            setStep({
              ...approving,
              text: approvingText(page.key),
              page,
              fingerprint,
            }),
        },
      );
      approved = true;
      current.approved();
      void options.onPaired();
      if (signal.aborted) return;
      setStep({
        ...approving,
        text: t("settings.agents.connectFinishing"),
        fingerprint,
        approved: true,
      });
      const outcome = await connector.connectAgentResult(id);
      if (signal.aborted) return;
      if (!outcome.ok) return notInstalled(outcome.message);
      setStep({
        kind: "done",
        text: outcome.installed
          ? t("settings.agents.connected")
          : t("settings.agents.approved", { label }),
      });
    } catch (error) {
      if (signal.aborted) return;
      stop();
      if (approved) return notInstalled(error);
      setStep({
        kind: "failed",
        title: t("settings.agents.connectFailed"),
        how: "here",
        problem: problemOf(error, t("settings.agents.connectFailed.text")),
        retry: {
          label: t("settings.agents.tryAgain"),
          run: () => void connect(agent),
        },
      });
    }
  }

  /** Goes to another step, and stops an attempt to pair that is under way. */
  function go(to: Step) {
    stop();
    setProblem(undefined);
    setStep(to);
  }

  return {
    step,
    setStep,
    problem,
    starting,
    offline,
    go,
    pair,
    approve,
    connect,
  };
}
