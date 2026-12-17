import { useCallback, useEffect, useId, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { CopyButton, CopyIconButton } from "../../../components/copy-button.js";
import { Failure, type FailureDetail } from "../../../components/failure.js";
import { ShortValue } from "../../../components/short-value.js";
import { Button } from "../../../components/ui/button.js";
import { Checkbox } from "../../../components/ui/checkbox.js";
import { Input } from "../../../components/ui/input.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../components/ui/select.js";
import { Switch } from "../../../components/ui/switch.js";
import {
  bridgeCommandLine,
  pairArrivalFromSearch,
  type BridgeCommand,
  type DesktopAgents,
  type PairArrival,
} from "../../../lib/desktop-agents.js";
import {
  errorCodeOf,
  errorSentence,
  explained,
  rawError,
  reasonOf,
} from "../../../lib/errors.js";
import type { RenownPage } from "../../../lib/host-key.js";
import { linkDomain } from "../../../lib/short-names.js";
import { CompactEmpty } from "../../../shell/empty-state.js";
import {
  around,
  formatDate,
  formatDateTime,
  formatRelative,
  t,
} from "../../../strings/index.js";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useSaveState,
} from "../layout.js";
import { AgentRow } from "./agent-row.js";
import { approveAgent } from "./approve-agent.js";
import { ProjectsPicker } from "./projects-picker.js";
import { RenewAgentDialog } from "./renew-agent.js";
import {
  DEFAULT_KEY_DAYS,
  KEY_DAYS_PRESETS,
  MAX_KEY_DAYS,
  type AgentAccess,
  type AgentGrant,
  type AgentsApi,
  type GrantableWorkspace,
  type GrantState,
  type KeyDays,
  type MyAgent,
  type MyAgents,
  type PairingState,
  type TailnetStatus,
} from "./api.js";

const POLL_MS = 1000;

/** What to approve in Renown while an approval waits for it. */
export const approvingText = (key: RenownPage["key"]) =>
  t(
    key === "server"
      ? "settings.agents.approvingServer"
      : "settings.agents.approving",
  );

const workspaceList = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * The pairing's steps: the form, the code, the request, then an outcome.
 * A claimed pairing skips the code; Connect Claude Code runs on its own.
 */
type Pairing =
  | { step: "form"; claim?: PairArrival }
  | {
      step: "code";
      pairingId: string;
      /** Null for a pairing the member claimed: the agent already has it. */
      code: string | null;
      label: string;
      names: string[];
      grants: AgentGrant[];
      days: KeyDays;
    }
  | {
      step: "request";
      pairingId: string;
      label: string;
      names: string[];
      grants: AgentGrant[];
      days: KeyDays;
      state: PairingState;
      typed: string;
      error?: string;
      /** Set while the approval runs: the key Renown is asked about. */
      busy?: RenownPage["key"];
    }
  | {
      step: "connect";
      label: string;
      stage: "starting" | RenownPage["key"] | "finishing";
      pairingId?: string;
      fingerprint?: string;
    }
  | { step: "done"; message: string; failed?: boolean }
  | {
      step: "failed";
      title: string;
      text: string;
      details?: readonly FailureDetail[];
      retry?: () => void;
    };

const grantOf = (grant: GrantState): AgentGrant => ({
  workspaceId: grant.workspaceId,
  access: grant.access,
  mayPostToGitHub: grant.mayPostToGitHub,
  defaultProjectId: grant.defaultProjectId,
  projectIds: grant.projectIds,
});

export const newGrant = (workspaceId: string): AgentGrant => ({
  workspaceId,
  access: "issues",
  mayPostToGitHub: false,
  defaultProjectId: null,
  projectIds: null,
});

/** A server's origin, with localhost and 127.0.0.1 as one. */
const originOf = (url: string | undefined) => {
  try {
    const parsed = new URL(url ?? "");
    if (parsed.hostname === "localhost") parsed.hostname = "127.0.0.1";
    return parsed.origin;
  } catch {
    return url;
  }
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The agent may act for the member, but Claude Code doesn't have it. */
const notInstalled = (label: string, error: unknown): Pairing => ({
  step: "failed",
  title: t("settings.agents.installFailed"),
  text: t("settings.agents.installFailed.text", { label }),
  details: [
    [t("failure.error"), rawError(error)],
    [t("failure.time"), formatDateTime(new Date())],
  ],
});

/** Polls until the pairing is requested by the key that printed `fingerprint`. */
async function requestedBy(
  api: AgentsApi,
  pairingId: string,
  fingerprint: string,
  live: () => boolean,
): Promise<string> {
  for (;;) {
    const state = await api.pairing(pairingId);
    if (state.status === "requested" && state.did) {
      if (state.fingerprint !== fingerprint)
        throw new Error(t("settings.agents.otherKey"));
      return state.did;
    }
    if (state.status === "expired")
      throw new Error(t("settings.agents.expired"));
    if (state.status === "rejected")
      throw new Error(t("settings.agents.rejected"));
    if (!live()) throw new Error(t("settings.agents.rejected"));
    await sleep(POLL_MS);
  }
}

/** The server agents pair with, by its domain, with Copy for the address (12 §4.7). */
function PairingServer({ url }: { url: string }) {
  const [before, after] = around("settings.myAgents.server", "server");
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="min-w-0">
        {before}
        <ShortValue
          short={linkDomain(url)}
          full={url}
          className="inline-block max-w-full align-bottom text-foreground"
        />
        {after}
      </span>
      <CopyIconButton value={url} label={t("settings.myAgents.copyServer")} />
    </span>
  );
}

export type MyAgentsSettingsProps = {
  /** The Switchboard the bridge pairs with. */
  serverUrl: string | undefined;
  api: AgentsApi | undefined;
  /** The desktop shell's agent functions; undefined in a browser. */
  desktop?: DesktopAgents;
  /** The open workspace, which Connect Claude Code prefers. */
  workspaceSlug?: string;
  /** A pairing a terminal or an agent started, for the member to claim. */
  claim?: PairArrival;
  /** The claim reached the form, so the route can drop it from the URL. */
  onClaimHandled?: () => void;
  now?: () => Date;
};

/**
 * Account → Your agents (10 "Pairing", "Expiry and revocation"): the
 * member's agents with what each may do in every workspace of this
 * Switchboard, pairing a new agent for several workspaces at once, Renew and
 * revoking an agent in one workspace or all of them.
 */
export function MyAgentsSettings(props: MyAgentsSettingsProps) {
  const { api, desktop, claim, onClaimHandled } = props;
  const now = props.now ?? (() => new Date());
  const [data, setData] = useState<MyAgents>();
  const [loadError, setLoadError] = useState<ReturnType<typeof explained>>();
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [renewingId, setRenewingId] = useState<string>();
  const [offline, setOffline] = useState(false);
  const { state: saveState, save } = useSaveState();
  /** The app's bridge; undefined while the shell answers or outside the app. */
  const [bridge, setBridge] = useState<BridgeCommand | null>();
  /** Bumped to abandon a running Connect Claude Code. */
  const connectRun = useRef(0);

  useEffect(() => {
    if (!desktop) return;
    let current = true;
    desktop.bridgeCommand().then(
      (found) => current && setBridge(found),
      () => current && setBridge(null),
    );
    return () => {
      current = false;
    };
  }, [desktop]);

  // A claim opens the form once; the route then drops it from the URL.
  const claimKey = claim ? JSON.stringify(claim) : undefined;
  const [shownClaim, setShownClaim] = useState<string>();
  if (claimKey !== shownClaim) {
    setShownClaim(claimKey);
    if (claim) setPairing({ step: "form", claim });
  }
  useEffect(() => {
    if (!claimKey) return;
    connectRun.current++;
    onClaimHandled?.();
  }, [claimKey, onClaimHandled]);

  const refresh = useCallback(
    async () =>
      api?.mine().then(
        (mine) => {
          setData(mine);
          setLoadError(undefined);
        },
        (error: unknown) =>
          setLoadError(
            explained(error, t("settings.myAgents.loadFailed.text")),
          ),
      ),
    [api],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const [tailnet, setTailnet] = useState<TailnetStatus | null>(null);
  useEffect(() => {
    let current = true;
    api?.tailnet().then(
      (status) => current && setTailnet(status),
      () => current && setTailnet(null),
    );
    return () => {
      current = false;
    };
  }, [api]);

  const waitingId = pairing?.step === "code" ? pairing.pairingId : undefined;
  useEffect(() => {
    if (!api || !waitingId) return;
    const timer = setInterval(() => {
      api
        .pairing(waitingId)
        .then((state) =>
          setPairing((current) => {
            if (current?.step !== "code" || current.pairingId !== waitingId)
              return current;
            if (state.status === "requested")
              return {
                step: "request",
                pairingId: waitingId,
                label: current.label,
                names: current.names,
                grants: current.grants,
                days: current.days,
                state,
                typed: "",
              };
            if (state.status === "rejected" || state.status === "expired")
              return {
                step: "done",
                message: t(
                  state.status === "expired"
                    ? "settings.agents.expired"
                    : "settings.agents.rejected",
                ),
              };
            return current;
          }),
        )
        .catch(() => setOffline(true));
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [api, waitingId]);

  const workspaces = data?.workspaces ?? [];
  const nameOf = (workspaceId: string) =>
    workspaces.find((entry) => entry.id === workspaceId)?.name ??
    t("settings.myAgents.unknownWorkspace");

  function failed(error: unknown) {
    if (errorCodeOf(error as Error) === "NETWORK") setOffline(true);
    else
      setPairing({
        step: "done",
        message: errorSentence(errorCodeOf(error as Error)),
        failed: true,
      });
  }

  async function start(label: string, grants: AgentGrant[], days: KeyDays) {
    if (!api) return;
    setOffline(false);
    try {
      const opened = await api.open({ label });
      setPairing({
        step: "code",
        ...opened,
        label,
        names: grants.map((grant) => nameOf(grant.workspaceId)),
        grants,
        days,
      });
    } catch (error) {
      failed(error);
    }
  }

  /** Flow B: the agent already holds the pairing; the member makes it theirs. */
  async function claimPairing(
    code: string,
    label: string,
    grants: AgentGrant[],
    days: KeyDays,
  ) {
    if (!api) return;
    setOffline(false);
    try {
      const { pairingId } = await api.claim({ code, label });
      const state = await api.pairing(pairingId).catch(() => undefined);
      const names = grants.map((grant) => nameOf(grant.workspaceId));
      setPairing(
        state?.status === "requested"
          ? {
              step: "request",
              pairingId,
              label,
              names,
              grants,
              days,
              state,
              typed: "",
            }
          : {
              step: "code",
              pairingId,
              code: null,
              label,
              names,
              grants,
              days,
            },
      );
    } catch (error) {
      failed(error);
    }
  }

  /**
   * Flow C: the shell runs the app's bridge with this pairing's code and
   * reads the fingerprint it printed, the pairing must be requested by that
   * key, and approveAgent checks it once more after Renown.
   */
  async function connect(label: string, grants: AgentGrant[], days: KeyDays) {
    const connector = desktop?.connector;
    const server = props.serverUrl;
    if (!api || !connector || !server) return;
    const run = ++connectRun.current;
    const live = () => connectRun.current === run;
    setOffline(false);
    setPairing({ step: "connect", label, stage: "starting" });
    const slugs = grants.flatMap((grant) => {
      const slug = workspaces.find(
        (entry) => entry.id === grant.workspaceId,
      )?.slug;
      return slug ? [slug] : [];
    });
    const workspace =
      grants.length === 1
        ? undefined
        : (slugs.find((slug) => slug === props.workspaceSlug) ?? slugs[0]);
    let pairingId: string | undefined;
    let approved = false;
    try {
      const opened = await api.open({ label });
      pairingId = opened.pairingId;
      if (!live()) return;
      setPairing({ step: "connect", label, stage: "starting", pairingId });
      const started = await connector.connectAgent({
        server,
        code: opened.code,
        client: "claude",
        ...(workspace ? { workspace } : {}),
      });
      const did = await requestedBy(
        api,
        opened.pairingId,
        started.fingerprint,
        live,
      );
      if (!live()) return;
      const waitFor = ({ key }: Pick<RenownPage, "key">) => {
        if (live())
          setPairing({
            step: "connect",
            label,
            stage: key,
            pairingId,
            fingerprint: started.fingerprint,
          });
      };
      waitFor({ key: "agent" });
      await approveAgent(
        api,
        {
          pairingId: opened.pairingId,
          did,
          days,
          fingerprint: started.fingerprint,
          grants,
        },
        { onPage: waitFor },
      );
      approved = true;
      void refresh();
      setPairing({
        step: "connect",
        label,
        stage: "finishing",
        fingerprint: started.fingerprint,
      });
      const outcome = await connector.connectAgentResult(started.id);
      if (!live()) return;
      setPairing(
        outcome.ok
          ? {
              step: "done",
              message: outcome.installed
                ? t("settings.agents.connected")
                : t("settings.agents.approved", { label }),
            }
          : notInstalled(label, outcome.message),
      );
    } catch (error) {
      if (!live()) return;
      if (pairingId && !approved)
        void api.reject(pairingId).catch(() => undefined);
      setPairing(
        approved
          ? notInstalled(label, error)
          : {
              step: "failed",
              title: t("settings.agents.connectFailed"),
              ...explained(error, t("settings.agents.connectFailed.text")),
              retry: () => void connect(label, grants, days),
            },
      );
    }
  }

  async function approve(request: Extract<Pairing, { step: "request" }>) {
    if (!api || !request.state.did) return;
    const waitFor = ({ key }: Pick<RenownPage, "key">) =>
      setPairing({ ...request, busy: key, error: undefined });
    waitFor({ key: "agent" });
    try {
      await approveAgent(
        api,
        {
          pairingId: request.pairingId,
          did: request.state.did,
          days: request.days,
          fingerprint: request.typed.trim(),
          grants: request.grants,
        },
        { onPage: waitFor },
      );
      setPairing({
        step: "done",
        message: t("settings.agents.approved", { label: request.label }),
      });
      void refresh();
    } catch (error) {
      const code = errorCodeOf(error as Error);
      if (code === "NETWORK") setOffline(true);
      setPairing({
        ...request,
        busy: undefined,
        error:
          code === "NETWORK"
            ? t("settings.agents.offline")
            : (reasonOf(error) ?? t("error.unknown")),
      });
    }
  }

  const change = (agentId: string, grant: AgentGrant) => {
    if (!api) return;
    void save(() => api.grant(agentId, grant).then(refresh));
  };
  const remove = (agentId: string, workspaceIds: string[]) => {
    if (!api) return;
    void save(() =>
      Promise.all(
        workspaceIds.map((workspaceId) => api.revoke(workspaceId, agentId)),
      ).then(refresh),
    );
  };

  const agents = data?.agents ?? [];
  const renewing = agents.find((agent) => agent.id === renewingId);
  return (
    <SettingsPage
      scope="account"
      title={t("settings.myAgents")}
      description={t("settings.myAgents.description")}
      save={saveState}
      action={
        pairing === null ? (
          <Button
            type="button"
            onClick={() => setPairing({ step: "form" })}
            disabled={!api || !data}
          >
            {t("settings.agents.authorize")}
          </Button>
        ) : undefined
      }
    >
      {offline && (
        <p role="status" className="rounded-md bg-muted px-4 py-2 text-sm">
          {t("settings.agents.offline")}
        </p>
      )}
      {pairing && (
        <SettingsGroup title={t("settings.agents.authorize")}>
          {pairing.step === "form" && data && (
            <PairingForm
              key={pairing.claim?.code ?? ""}
              workspaces={workspaces}
              claim={pairing.claim}
              claimError={
                pairing.claim?.server &&
                originOf(pairing.claim.server) !== originOf(props.serverUrl)
                  ? t("settings.agents.claimServer", {
                      server: pairing.claim.server,
                      here: props.serverUrl ?? "",
                    })
                  : undefined
              }
              connectLabel={
                desktop?.connector && bridge && props.serverUrl
                  ? t("settings.agents.connectLabel", {
                      hostname: bridge.hostname,
                    })
                  : undefined
              }
              onCancel={() => setPairing(null)}
              onSubmit={(label, grants, days, typed) => {
                const code = pairing.claim?.code ?? typed;
                void (code
                  ? claimPairing(code, label, grants, days)
                  : start(label, grants, days));
              }}
              onConnect={(label, grants, days) =>
                void connect(label, grants, days)
              }
            />
          )}
          {pairing.step === "code" && (
            <div className="flex flex-col gap-3 text-sm">
              {pairing.code !== null && (
                <>
                  <span className="text-muted-foreground">
                    {t("settings.agents.code")}
                  </span>
                  <code
                    data-testid="pairing-code"
                    className="font-mono text-2xl tracking-widest"
                  >
                    {pairing.code}
                  </code>
                  {(!desktop || bridge !== undefined) && (
                    <PairCommand
                      command={t("settings.agents.pairCommand", {
                        command: bridgeCommandLine(bridge ?? null),
                        server: props.serverUrl ?? "",
                        code: pairing.code,
                      })}
                      bundled={Boolean(bridge)}
                    />
                  )}
                </>
              )}
              <span className="text-muted-foreground">
                {pairing.code === null
                  ? t("settings.agents.claimWaiting")
                  : t("settings.agents.waiting")}
              </span>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    void api?.reject(pairing.pairingId).catch(() => undefined);
                    setPairing(null);
                  }}
                >
                  {t("settings.agents.cancel")}
                </Button>
              </div>
            </div>
          )}
          {pairing.step === "request" && (
            <form
              className="flex flex-col gap-3 text-sm"
              onSubmit={(event) => {
                event.preventDefault();
                void approve(pairing);
              }}
            >
              <p>
                {t("settings.agents.request", {
                  label: pairing.label,
                  fingerprint: pairing.state.fingerprint ?? "",
                  workspaces: workspaceList.format(pairing.names),
                })}
              </p>
              <label className="flex flex-col gap-1">
                <span>{t("settings.agents.fingerprint")}</span>
                <Input
                  aria-label={t("settings.agents.fingerprint")}
                  value={pairing.typed}
                  maxLength={8}
                  autoComplete="off"
                  className="w-40 font-mono"
                  onChange={(event) =>
                    setPairing({ ...pairing, typed: event.target.value })
                  }
                />
                <span className="text-xs text-muted-foreground">
                  {t("settings.agents.fingerprintHint")}
                </span>
              </label>
              {pairing.busy && (
                <p role="status">{approvingText(pairing.busy)}</p>
              )}
              {pairing.error && (
                <p role="alert" className="text-destructive">
                  {pairing.error}
                </p>
              )}
              <div className="flex gap-2">
                <Button
                  type="submit"
                  disabled={
                    pairing.busy !== undefined ||
                    pairing.typed.trim().length !== 8
                  }
                >
                  {t("settings.agents.approve")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pairing.busy !== undefined}
                  onClick={() => {
                    void api?.reject(pairing.pairingId).catch(() => undefined);
                    setPairing({
                      step: "done",
                      message: t("settings.agents.rejected"),
                    });
                  }}
                >
                  {t("settings.agents.reject")}
                </Button>
              </div>
            </form>
          )}
          {pairing.step === "connect" && (
            <div className="flex flex-col gap-3 text-sm">
              <p role="status">
                {pairing.stage === "starting"
                  ? t("settings.agents.connectStarting")
                  : pairing.stage === "finishing"
                    ? t("settings.agents.connectFinishing")
                    : approvingText(pairing.stage)}
              </p>
              {pairing.fingerprint && (
                <span className="font-mono text-xs text-muted-foreground">
                  {t("settings.myAgents.key", {
                    fingerprint: pairing.fingerprint,
                  })}
                </span>
              )}
              {pairing.stage !== "finishing" && (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      connectRun.current++;
                      const { pairingId } = pairing;
                      if (pairingId)
                        void api?.reject(pairingId).catch(() => undefined);
                      setPairing(null);
                    }}
                  >
                    {t("settings.agents.cancel")}
                  </Button>
                </div>
              )}
            </div>
          )}
          {pairing.step === "failed" && (
            <Failure
              title={pairing.title}
              text={pairing.text}
              details={pairing.details}
              action={
                pairing.retry && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={pairing.retry}
                  >
                    <RefreshCw aria-hidden />
                    {t("settings.agents.tryAgain")}
                  </Button>
                )
              }
              onDismiss={() => setPairing(null)}
            />
          )}
          {pairing.step === "done" && (
            <div className="flex items-center justify-between gap-3 text-sm">
              <p
                role={pairing.failed ? "alert" : "status"}
                className={pairing.failed ? "text-destructive" : undefined}
              >
                {pairing.message}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPairing(null)}
              >
                {t("settings.agents.cancel")}
              </Button>
            </div>
          )}
        </SettingsGroup>
      )}
      <SettingsGroup
        title={t("settings.myAgents.list")}
        description={
          props.serverUrl ? (
            <PairingServer url={props.serverUrl} />
          ) : (
            t("settings.myAgents.noServer")
          )
        }
      >
        {loadError && (
          <div className="py-4">
            <Failure
              title={t("settings.myAgents.loadFailed")}
              {...loadError}
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void refresh()}
                >
                  <RefreshCw aria-hidden />
                  {t("settings.agents.tryAgain")}
                </Button>
              }
            />
          </div>
        )}
        {data && agents.length === 0 && (
          <CompactEmpty art="empty">
            {t("settings.myAgents.empty")}
          </CompactEmpty>
        )}
        {tailnet && <OtherMachines status={tailnet} />}
        {agents.length > 0 && (
          <ul className="flex flex-col">
            {agents.map((agent) => (
              <AgentEntry
                key={agent.id}
                agent={agent}
                workspaces={workspaces}
                now={now()}
                onRenew={() => setRenewingId(agent.id)}
                onChange={(grant) => change(agent.id, grant)}
                onRemove={(workspaceIds) => remove(agent.id, workspaceIds)}
              />
            ))}
          </ul>
        )}
      </SettingsGroup>
      {api && renewing && (
        <RenewAgentDialog
          api={api}
          agent={renewing}
          now={now()}
          onRenewed={refresh}
          onClose={() => setRenewingId(undefined)}
        />
      )}
    </SettingsPage>
  );
}

function AgentEntry(props: {
  agent: MyAgent;
  workspaces: GrantableWorkspace[];
  now: Date;
  onRenew: () => void;
  onChange: (grant: AgentGrant) => void;
  onRemove: (workspaceIds: string[]) => void;
}) {
  const { agent, workspaces, now } = props;
  const live = agent.grants.filter((grant) => grant.revokedAt === null);
  const expires = agent.expiresAt ? Date.parse(agent.expiresAt) : undefined;
  // Renown signs nothing new for a key while its last approval holds, so a
  // renewal before the expiry would change nothing (docs/spikes/q08).
  const ended = expires !== undefined && expires <= now.getTime();
  const addable = workspaces.filter(
    (workspace) =>
      !agent.grants.some((grant) => grant.workspaceId === workspace.id),
  );
  return (
    <li
      role="group"
      aria-label={agent.label}
      className="flex flex-col border-b border-border py-2 last:border-0"
    >
      <AgentRow
        label={agent.label}
        revoked={live.length === 0}
        facts={[
          t("settings.myAgents.key", { fingerprint: agent.appKey.slice(-8) }),
          ...(agent.client ? [agent.client] : []),
          ...(agent.expiresAt
            ? [
                t(ended ? "settings.agents.ended" : "settings.agents.expires", {
                  when: formatDate(agent.expiresAt, now),
                }),
              ]
            : []),
        ]}
      >
        {live.length > 0 && ended && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={props.onRenew}
          >
            {t("settings.agents.renew")}
          </Button>
        )}
        {live.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              props.onRemove(live.map((grant) => grant.workspaceId))
            }
          >
            {t("settings.myAgents.revokeAll")}
          </Button>
        )}
      </AgentRow>
      {agent.grants.map((grant) => {
        const workspace = workspaces.find(
          (entry) => entry.id === grant.workspaceId,
        );
        const name = workspace?.name ?? t("settings.myAgents.unknownWorkspace");
        return (
          <div
            key={grant.workspaceId}
            role="group"
            aria-label={name}
            className="flex flex-wrap items-center gap-3 py-2 pl-7"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm">{name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {grant.revokedAt
                  ? t("settings.myAgents.removed")
                  : grant.lastUsedAt
                    ? t("settings.agents.lastUsed", {
                        when: formatRelative(new Date(grant.lastUsedAt), now),
                      })
                    : t("settings.agents.neverUsed")}
              </span>
            </span>
            {!grant.revokedAt && (
              <>
                {workspace && (
                  <GrantControls
                    grant={grantOf(grant)}
                    projects={workspace.projects}
                    onChange={props.onChange}
                  />
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => props.onRemove([grant.workspaceId])}
                >
                  {t("settings.myAgents.remove")}
                </Button>
              </>
            )}
          </div>
        );
      })}
      {live.length > 0 && addable.length > 0 && (
        <div className="py-2 pl-7">
          <Select
            value=""
            onValueChange={(workspaceId) =>
              props.onChange(newGrant(workspaceId))
            }
          >
            <SelectTrigger
              aria-label={t("settings.myAgents.add")}
              className="w-52"
              size="sm"
            >
              <SelectValue placeholder={t("settings.myAgents.add")} />
            </SelectTrigger>
            <SelectContent>
              {addable.map((workspace) => (
                <SelectItem key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </li>
  );
}

/** Access, projects and the GitHub switch of one grant. */
export function GrantControls(props: {
  grant: AgentGrant;
  projects: GrantableWorkspace["projects"];
  onChange: (grant: AgentGrant) => void;
}) {
  const { grant } = props;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Select
        value={grant.access}
        onValueChange={(value) =>
          props.onChange({ ...grant, access: value as AgentAccess })
        }
      >
        <SelectTrigger
          aria-label={t("settings.agents.access")}
          className="w-32"
          size="sm"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="issues">
            {t("settings.agents.access.issues")}
          </SelectItem>
          <SelectItem value="read-only">
            {t("settings.agents.access.readOnly")}
          </SelectItem>
        </SelectContent>
      </Select>
      <ProjectsPicker
        value={grant.projectIds}
        projects={props.projects}
        onChange={(projectIds) => props.onChange({ ...grant, projectIds })}
      />
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <Switch
          aria-label={t("settings.agents.github")}
          checked={grant.mayPostToGitHub}
          onCheckedChange={(checked) =>
            props.onChange({ ...grant, mayPostToGitHub: checked })
          }
        />
        {t("settings.agents.github")}
      </label>
    </div>
  );
}

const SETUP_CLIENTS = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["cursor", "Cursor"],
] as const;

/** One command for PowerShell, cmd and a POSIX shell alike. */
export const setupCommand = (serving: string, client: string) =>
  `node -e "fetch('${serving}/api/issueyard/bridge/setup.mjs?client=${client}').then(r=>r.text()).then(s=>import('data:text/javascript,'+encodeURIComponent(s)))"`;

function OtherMachines(props: { status: TailnetStatus }) {
  const { status } = props;
  const [client, setClient] = useState<string>("claude");
  const reason =
    status.state === "unavailable"
      ? t("settings.myAgents.tailnet.unavailable")
      : status.state === "stopped"
        ? t("settings.myAgents.tailnet.stopped")
        : !status.serving || status.missing.length > 0
          ? t("settings.myAgents.tailnet.notServed", {
              paths: workspaceList.format(status.missing),
            })
          : undefined;
  return (
    <div
      role="group"
      aria-label={t("settings.myAgents.otherMachines")}
      className="flex flex-col gap-2 border-b border-border py-3 text-sm"
    >
      <span>{t("settings.myAgents.otherMachines")}</span>
      {reason || !status.serving ? (
        <span className="text-xs text-muted-foreground">{reason}</span>
      ) : (
        <>
          <Select value={client} onValueChange={setClient}>
            <SelectTrigger
              aria-label={t("settings.myAgents.otherMachinesClient")}
              className="w-40"
              size="sm"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SETUP_CLIENTS.map(([value, name]) => (
                <SelectItem key={value} value={value}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <PairCommand
            label={t("settings.myAgents.otherMachinesHint")}
            command={setupCommand(status.serving, client)}
            bundled
          />
        </>
      )}
    </div>
  );
}

/** A setup command to copy. It shows only on request: people paste it, they don't read it. */
function PairCommand(props: {
  command: string;
  bundled: boolean;
  label?: string;
}) {
  const [shown, setShown] = useState(false);
  const id = useId();
  return (
    <>
      <span className="text-muted-foreground">
        {props.label ?? t("settings.agents.command")}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton
          variant="default"
          size="sm"
          value={props.command}
          label={t("settings.agents.copy")}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          aria-expanded={shown}
          aria-controls={shown ? id : undefined}
          onClick={() => setShown(!shown)}
        >
          {shown
            ? t("settings.agents.hideCommand")
            : t("settings.agents.showCommand")}
        </Button>
      </div>
      {shown && (
        <code
          id={id}
          data-testid="pair-command"
          className="block min-w-0 rounded-md bg-muted px-3 py-2 font-mono text-xs wrap-anywhere"
        >
          {props.command}
        </code>
      )}
      {!props.bundled && (
        <span className="text-xs text-muted-foreground">
          {t("settings.agents.bridgeHint")}
        </span>
      )}
    </>
  );
}

function PairingForm(props: {
  workspaces: GrantableWorkspace[];
  /** Claim mode: the agent's code, and the label its link suggested. */
  claim?: PairArrival;
  /** Why this claim can't go ahead here. */
  claimError?: string;
  /** Connect Claude Code's label when the label is empty; unset hides it. */
  connectLabel?: string;
  onCancel: () => void;
  /** `code`: one the member typed, from a terminal or an agent that started the pairing. */
  onSubmit: (
    label: string,
    grants: AgentGrant[],
    days: KeyDays,
    code?: string,
  ) => void;
  onConnect: (label: string, grants: AgentGrant[], days: KeyDays) => void;
}) {
  const { workspaces, connectLabel } = props;
  const [label, setLabel] = useState(props.claim?.label ?? "");
  /** The member has a code a terminal or an agent showed, and types it. */
  const [enteringCode, setEnteringCode] = useState(false);
  const [typed, setTyped] = useState("");
  const typedClaim = props.claim
    ? undefined
    : pairArrivalFromSearch({ pairAgent: typed.replace(/[\s-]/g, "") });
  const claim = props.claim ?? typedClaim;
  const [grants, setGrants] = useState<Map<string, AgentGrant>>(new Map());
  const [days, setDays] = useState<KeyDays | null>(DEFAULT_KEY_DAYS);
  const choose = (chosen: GrantableWorkspace[]) =>
    setGrants(
      new Map(
        chosen.map((workspace) => [
          workspace.id,
          grants.get(workspace.id) ?? newGrant(workspace.id),
        ]),
      ),
    );
  const toggle = (workspace: GrantableWorkspace, on: boolean) => {
    const next = new Map(grants);
    if (on) next.set(workspace.id, newGrant(workspace.id));
    else next.delete(workspace.id);
    setGrants(next);
  };
  const update = (grant: AgentGrant) =>
    setGrants(new Map(grants).set(grant.workspaceId, grant));
  const chosen = () =>
    workspaces.flatMap((workspace) => {
      const grant = grants.get(workspace.id);
      return grant ? [grant] : [];
    });
  return (
    <form
      className="flex flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (days === null) return;
        props.onSubmit(label.trim(), chosen(), days, typedClaim?.code);
      }}
    >
      {props.claim && (
        <div className="flex flex-col gap-2 pb-4 text-sm">
          <p>{t("settings.agents.claim", { code: props.claim.code })}</p>
          <code
            data-testid="pairing-code"
            className="font-mono text-2xl tracking-widest"
          >
            {props.claim.code}
          </code>
          {props.claimError && (
            <p role="alert" className="text-destructive">
              {props.claimError}
            </p>
          )}
        </div>
      )}
      <SettingsRow
        label={t("settings.agents.label")}
        description={t("settings.agents.labelHint")}
      >
        <Input
          aria-label={t("settings.agents.label")}
          value={label}
          placeholder={claim ? undefined : connectLabel}
          maxLength={80}
          onChange={(event) => setLabel(event.target.value)}
          className="w-full"
        />
      </SettingsRow>
      <SettingsRow
        label={t("settings.agents.keyDays")}
        description={t("settings.agents.keyDaysHint")}
      >
        <KeyDaysPicker days={days} onChange={setDays} />
      </SettingsRow>
      <div className="flex flex-col gap-2 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm">{t("settings.myAgents.workspaces")}</span>
            <span className="text-xs text-muted-foreground">
              {t("settings.myAgents.workspacesHint")}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              choose(
                workspaces.filter((workspace) => workspace.role === "owner"),
              )
            }
          >
            {t("settings.myAgents.owned")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => choose(workspaces)}
          >
            {t("settings.myAgents.selectAll")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => choose([])}
          >
            {t("settings.myAgents.selectNone")}
          </Button>
        </div>
        {workspaces.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            {t("settings.myAgents.noWorkspaces")}
          </p>
        ) : (
          workspaces.map((workspace) => {
            const grant = grants.get(workspace.id);
            return (
              <div
                key={workspace.id}
                role="group"
                aria-label={workspace.name}
                className="flex min-h-10 flex-wrap items-center gap-3 py-1"
              >
                <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                  <Checkbox
                    aria-label={workspace.name}
                    checked={grant !== undefined}
                    onCheckedChange={(checked) =>
                      toggle(workspace, checked === true)
                    }
                  />
                  <span className="truncate">{workspace.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {t(`role.${workspace.role}`)}
                  </span>
                </label>
                {grant && (
                  <GrantControls
                    grant={grant}
                    projects={workspace.projects}
                    onChange={update}
                  />
                )}
              </div>
            );
          })
        )}
      </div>
      <div className="flex flex-wrap gap-2 pt-4">
        <Button
          type="submit"
          disabled={
            label.trim().length === 0 ||
            grants.size === 0 ||
            days === null ||
            props.claimError !== undefined
          }
        >
          {claim ? t("settings.agents.continue") : t("settings.agents.create")}
        </Button>
        {!claim && connectLabel && (
          <Button
            type="button"
            variant="outline"
            disabled={grants.size === 0 || days === null}
            onClick={() =>
              days !== null &&
              props.onConnect(label.trim() || connectLabel, chosen(), days)
            }
          >
            {t("settings.agents.connect")}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={props.onCancel}>
          {t("settings.agents.cancel")}
        </Button>
        {!props.claim &&
          (enteringCode ? (
            <Input
              aria-label={t("settings.agents.typedCode")}
              placeholder={t("settings.agents.typedCode")}
              title={t("settings.agents.typedCodeHint")}
              value={typed}
              maxLength={16}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setTyped(event.target.value)}
              autoFocus
              className="ms-auto w-44 font-mono uppercase"
            />
          ) : (
            <Button
              type="button"
              variant="link"
              className="ms-auto"
              onClick={() => setEnteringCode(true)}
            >
              {t("settings.agents.haveCode")}
            </Button>
          ))}
      </div>
      {!props.claim && enteringCode && (
        <p className="pt-2 text-xs text-muted-foreground">
          {typedClaim
            ? t("settings.agents.claim", { code: typedClaim.code })
            : t("settings.agents.typedCodeHint")}
        </p>
      )}
    </form>
  );
}

/** A whole number of days a key may last, or null. */
function parseKeyDays(text: string): KeyDays | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const days = Number(text);
  return days >= 1 && days <= MAX_KEY_DAYS ? days : null;
}

export const keyDaysLabel = (days: KeyDays) =>
  days === 1
    ? t("settings.agents.keyDays.day")
    : days === 365
      ? t("settings.agents.keyDays.year")
      : t("settings.agents.keyDays.days", { count: days });

/** How long the agent's key stays valid: a preset, or a number of days. */
export function KeyDaysPicker(props: {
  days: KeyDays | null;
  onChange: (days: KeyDays | null) => void;
}) {
  const [custom, setCustom] = useState(
    props.days === null || !KEY_DAYS_PRESETS.includes(props.days),
  );
  const [text, setText] = useState(
    custom && props.days !== null ? String(props.days) : "",
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={custom ? "custom" : String(props.days)}
        onValueChange={(value) => {
          setCustom(value === "custom");
          props.onChange(
            value === "custom" ? parseKeyDays(text) : Number(value),
          );
        }}
      >
        <SelectTrigger
          aria-label={t("settings.agents.keyDays")}
          className="w-32"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {KEY_DAYS_PRESETS.map((days) => (
            <SelectItem key={days} value={String(days)}>
              {keyDaysLabel(days)}
            </SelectItem>
          ))}
          <SelectItem value="custom">
            {t("settings.agents.keyDays.custom")}
          </SelectItem>
        </SelectContent>
      </Select>
      {custom && (
        <>
          <Input
            aria-label={t("settings.agents.keyDays.count")}
            inputMode="numeric"
            value={text}
            maxLength={3}
            onChange={(event) => {
              setText(event.target.value);
              props.onChange(parseKeyDays(event.target.value));
            }}
            className="w-20"
          />
          <span className="text-xs text-muted-foreground">
            {t("settings.agents.keyDays.range", { max: MAX_KEY_DAYS })}
          </span>
        </>
      )}
    </div>
  );
}
