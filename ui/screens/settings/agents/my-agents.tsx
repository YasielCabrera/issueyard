import { Bot, ChevronRight, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Failure } from "../../../components/failure.js";
import { Button } from "../../../components/ui/button.js";
import { Skeleton } from "../../../components/ui/skeleton.js";
import type {
  BridgeCommand,
  DesktopAgents,
  PairArrival,
} from "../../../lib/desktop-agents.js";
import { explained } from "../../../lib/errors.js";
import { cn } from "../../../lib/utils.js";
import { CompactEmpty, EmptyState } from "../../../shell/empty-state.js";
import { t } from "../../../strings/index.js";
import { SettingsPage, useSaveState } from "../layout.js";
import { AgentEntry } from "./agent-entry.js";
import { onAgentRequest } from "./agent-request-events.js";
import type {
  AgentGrant,
  AgentsApi,
  MyAgent,
  MyAgents,
  TailnetStatus,
} from "./api.js";
import { inOrder, isLive } from "./grants.js";
import { PairAgentDialog } from "./pair-agent.js";
import { RemoveAgentDialog } from "./remove-agent.js";
import { RenewAgentDialog } from "./renew-agent.js";

export type MyAgentsSettingsProps = {
  /** The Switchboard the bridge pairs with. */
  serverUrl: string | undefined;
  api: AgentsApi | undefined;
  /** The desktop shell's agent functions; undefined in a browser. */
  desktop?: DesktopAgents;
  /** The open workspace, which Claude Code on this computer prefers. */
  workspaceSlug?: string;
  /** A pairing a terminal or an agent started, for the member to claim. */
  claim?: PairArrival;
  /** The claim reached the dialog, so the route can drop it from the URL. */
  onClaimHandled?: () => void;
  now?: () => Date;
};

/** A grant the member just changed, shown until the Switchboard answers. */
type Edit = { agentId: string; grant: AgentGrant };

const edited = (agent: MyAgent, edits: readonly Edit[]): MyAgent => {
  const mine = edits.filter((edit) => edit.agentId === agent.id);
  if (mine.length === 0) return agent;
  const grants = [...agent.grants];
  for (const { grant } of mine) {
    const at = grants.findIndex(
      (each) => each.workspaceId === grant.workspaceId,
    );
    if (at < 0) grants.push({ ...grant, revokedAt: null, lastUsedAt: null });
    else grants[at] = { ...grants[at], ...grant };
  }
  return { ...agent, grants };
};

/**
 * Account → Your agents (10 "Pairing", "Expiry and revocation"): a line per
 * agent that says what it may do and opens to its controls, one button that
 * pairs a new one, and the revoked agents folded at the end.
 */
export function MyAgentsSettings(props: MyAgentsSettingsProps) {
  const { api, desktop, claim, onClaimHandled } = props;
  const now = props.now ?? (() => new Date());
  const [data, setData] = useState<MyAgents>();
  const [loadError, setLoadError] = useState<ReturnType<typeof explained>>();
  const [pairing, setPairing] = useState<{ claim?: PairArrival }>();
  const [renewingId, setRenewingId] = useState<string>();
  const [removing, setRemoving] = useState<{
    agentId: string;
    workspaceId?: string | undefined;
  }>();
  const [edits, setEdits] = useState<readonly Edit[]>([]);
  const { state: saveState, save } = useSaveState();

  const [bridge, setBridge] = useState<BridgeCommand | null>();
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

  // A claim opens the dialog once; the route then drops it from the URL.
  const claimKey = claim ? JSON.stringify(claim) : undefined;
  const [shownClaim, setShownClaim] = useState<string>();
  if (claimKey !== shownClaim) {
    setShownClaim(claimKey);
    if (claim) setPairing({ claim });
  }
  useEffect(() => {
    if (claimKey) onClaimHandled?.();
  }, [claimKey, onClaimHandled]);

  const latestLoad = useRef(0);
  const refresh = useCallback(async () => {
    const load = ++latestLoad.current;
    await api?.mine().then(
      (mine) => {
        if (latestLoad.current !== load) return;
        setData(mine);
        setLoadError(undefined);
      },
      (error: unknown) => {
        if (latestLoad.current === load)
          setLoadError(
            explained(error, t("settings.myAgents.loadFailed.text")),
          );
      },
    );
  }, [api]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(
    () =>
      onAgentRequest((event) => {
        if (event === "approved") void refresh();
      }),
    [refresh],
  );

  // Asked again whenever the dialog opens: people start Tailscale in between.
  const [tailnet, setTailnet] = useState<TailnetStatus | null>(null);
  const pairs = pairing !== undefined;
  useEffect(() => {
    let current = true;
    api?.tailnet().then(
      (status) => current && setTailnet(status),
      () => current && setTailnet(null),
    );
    return () => {
      current = false;
    };
  }, [api, pairs]);

  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const change = (agentId: string, grant: AgentGrant) => {
    if (!api) return;
    void save(() => {
      const edit = { agentId, grant };
      setEdits((all) => [...all, edit]);
      // One at a time, so the last change to a grant is the one that stays.
      const write = writes.current
        .then(() => api.grant(agentId, grant))
        .then(refresh)
        .finally(() => setEdits((all) => all.filter((each) => each !== edit)));
      writes.current = write.catch(() => undefined);
      return write;
    });
  };
  async function revoke(agentId: string, workspaceIds: string[]) {
    if (!api) return;
    const results = await Promise.allSettled(
      workspaceIds.map((workspaceId) => api.revoke(workspaceId, agentId)),
    );
    await refresh();
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  const { workspaces, agents } = inOrder({
    workspaces: data?.workspaces ?? [],
    agents: (data?.agents ?? []).map((agent) => edited(agent, edits)),
  });
  const nameOf = (workspaceId: string) =>
    workspaces.find((workspace) => workspace.id === workspaceId)?.name ??
    t("settings.myAgents.unknownWorkspace");
  const live = agents.filter((agent) => agent.grants.some(isLive));
  const revoked = agents.filter((agent) => !agent.grants.some(isLive));
  const renewing = agents.find((agent) => agent.id === renewingId);
  const losing = agents.find((agent) => agent.id === removing?.agentId);
  const losingIds = (losing?.grants ?? [])
    .filter(isLive)
    .map((grant) => grant.workspaceId);

  const page = useRef<HTMLDivElement>(null);
  /** The agent's row while it is listed, else Pair agent. */
  const focusAgent = (agentId?: string) => (event: Event) => {
    event.preventDefault();
    const row = [
      ...(page.current?.querySelectorAll<HTMLElement>("[data-agent]") ?? []),
    ].find((each) => each.dataset.agent === agentId);
    (
      row ?? page.current?.querySelector<HTMLElement>("[data-pair-agent]")
    )?.focus();
  };

  const pairButton = (
    <Button
      type="button"
      data-pair-agent
      onClick={() => setPairing({})}
      disabled={!api || !data}
    >
      {t("settings.agents.pair")}
    </Button>
  );
  const empty = data !== undefined && live.length === 0;
  return (
    <div ref={page} className="contents">
      <SettingsPage
        scope="account"
        title={t("settings.myAgents")}
        description={t("settings.myAgents.description")}
        save={saveState}
        action={empty ? undefined : pairButton}
      >
        <div className="@container/agents flex flex-col gap-4">
          {loadError && (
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
          )}
          {!api ? (
            <CompactEmpty art="empty">
              {t("settings.myAgents.noServer")}
            </CompactEmpty>
          ) : (
            !data && !loadError && <AgentsSkeleton />
          )}
          {empty && (
            <EmptyState
              art="empty"
              title={t("settings.myAgents.empty")}
              description={t("settings.myAgents.emptyHint")}
              action={pairButton}
            />
          )}
          {live.length > 0 && (
            <ul className="flex flex-col border-t">
              {live.map((agent) => (
                <li key={agent.id}>
                  <AgentEntry
                    agent={agent}
                    workspaces={workspaces}
                    now={now()}
                    onRenew={() => setRenewingId(agent.id)}
                    onChange={(grant) => change(agent.id, grant)}
                    onRemove={(workspaceId) =>
                      setRemoving({ agentId: agent.id, workspaceId })
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          {revoked.length > 0 && <RevokedAgents agents={revoked} />}
        </div>
      </SettingsPage>
      {api && data && pairing && (
        <PairAgentDialog
          key={pairing.claim?.code ?? ""}
          api={api}
          serverUrl={props.serverUrl}
          desktop={desktop}
          bridge={bridge}
          tailnet={tailnet}
          workspaces={workspaces}
          workspaceSlug={props.workspaceSlug}
          claim={pairing.claim}
          onPaired={refresh}
          onClose={() => setPairing(undefined)}
          onCloseAutoFocus={focusAgent()}
        />
      )}
      {api && renewing && (
        <RenewAgentDialog
          api={api}
          agent={renewing}
          now={now()}
          onRenewed={refresh}
          onClose={() => setRenewingId(undefined)}
        />
      )}
      {losing && removing && (
        <RemoveAgentDialog
          label={losing.label}
          names={losingIds.map(nameOf)}
          workspace={
            removing.workspaceId ? nameOf(removing.workspaceId) : undefined
          }
          onConfirm={async () => {
            const { workspaceId } = removing;
            await revoke(losing.id, workspaceId ? [workspaceId] : losingIds);
            toast(
              workspaceId
                ? t("settings.myAgents.removedToast", {
                    label: losing.label,
                    workspace: nameOf(workspaceId),
                  })
                : t("settings.myAgents.revokedToast", { label: losing.label }),
            );
          }}
          onClose={() => setRemoving(undefined)}
          onCloseAutoFocus={focusAgent(losing.id)}
        />
      )}
    </div>
  );
}

function AgentsSkeleton() {
  return (
    <div
      role="status"
      aria-label={t("settings.myAgents.loading")}
      className="flex flex-col border-t"
    >
      {["w-44", "w-60", "w-52"].map((width) => (
        <div key={width} className="flex items-center gap-3 border-b py-3.5">
          <Skeleton className="size-4 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex h-5 items-center">
              <Skeleton className={cn("h-3.5 max-w-full", width)} />
            </span>
            <span className="flex h-4 items-center">
              <Skeleton className="h-3 w-72 max-w-full" />
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Agents that work nowhere any more. They can't come back, so they only list. */
function RevokedAgents(props: { agents: MyAgent[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="flex flex-col items-start">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className="-ms-2 font-normal text-muted-foreground"
        onClick={() => setOpen(!open)}
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "motion-safe:transition-transform motion-safe:duration-150",
            open && "rotate-90",
          )}
        />
        {t("settings.myAgents.revoked", { count: props.agents.length })}
      </Button>
      {open && (
        <ul id={id} className="w-full">
          {props.agents.map((agent) => (
            <li
              key={agent.id}
              className="flex items-center gap-3 py-2.5 text-muted-foreground"
            >
              <Bot aria-hidden className="size-4 shrink-0" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm" title={agent.label}>
                  {agent.label}
                </span>
                <span className="text-xs">
                  {t("settings.myAgents.key", {
                    fingerprint: agent.appKey.slice(-8),
                  })}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
