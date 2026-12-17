import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
  useRenownUrl,
} from "@powerhousedao/reactor-browser";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../../components/ui/button.js";
import { Checkbox } from "../../../components/ui/checkbox.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.js";
import { errorCodeOf, errorSentence, reasonOf } from "../../../lib/errors.js";
import type { RenownPage } from "../../../lib/host-key.js";
import { openPage } from "../../../lib/open-page.js";
import { switchboardOrigin } from "../../../lib/use-index-api.js";
import { useAccount } from "../../../shell/account-menu.js";
import { formatDate, t } from "../../../strings/index.js";
import { permission, showNotification } from "../../inbox/desktop.js";
import {
  DEFAULT_KEY_DAYS,
  httpAgentsApi,
  type AgentGrant,
  type AgentsApi,
  type GrantableWorkspace,
  type IncomingPairing,
  type KeyDays,
} from "./api.js";
import { approveAgent } from "./approve-agent.js";
import {
  GrantControls,
  KeyDaysPicker,
  approvingText,
  keyDaysLabel,
  newGrant,
} from "./my-agents.js";

const POLL_MS = 3000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Tailscale's `Hostinfo.OS`, as people write it. */
export function osName(os: string): string {
  const known: Record<string, string> = {
    windows: "Windows",
    linux: "Linux",
    macos: "macOS",
    ios: "iOS",
    android: "Android",
  };
  return known[os.toLowerCase()] ?? os;
}

function useIncoming(api: AgentsApi | undefined): IncomingPairing[] {
  const [incoming, setIncoming] = useState<IncomingPairing[]>([]);
  useEffect(() => {
    if (!api) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (document.visibilityState === "visible") {
        const listed = await api.incoming().catch(() => undefined);
        if (listed === null) stopped = true;
        else if (listed) setIncoming(listed);
      }
      if (!stopped) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [api]);
  return incoming;
}

/** The app shell's prompt, on the Switchboard this Connect talks to. */
export function AgentRequestsHost() {
  const account = useAccount();
  const origin = switchboardOrigin(useDefaultDrivesUrl());
  const renownUrl = useRenownUrl();
  const signedIn = Boolean(account?.address);
  const api = useMemo(
    () =>
      origin && signedIn
        ? httpAgentsApi({
            origin,
            renownUrl,
            token: ambientRenownTokenProvider,
            openWindow: openPage,
          })
        : undefined,
    [origin, renownUrl, signedIn],
  );
  return <AgentRequests api={api} />;
}

/**
 * The prompt for a pairing one of the owner's Tailscale devices started
 * (10 "Starting from the terminal or the agent"): the device Tailscale
 * named, the key's fingerprint, and the default access, which Change access
 * opens. Nobody types the code or the fingerprint.
 */
export function AgentRequests(props: {
  api: AgentsApi | undefined;
  now?: () => Date;
}) {
  const { api } = props;
  const incoming = useIncoming(api);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const announced = useRef(new Set<string>());

  useEffect(() => {
    for (const request of incoming) {
      if (announced.current.has(request.pairingId)) continue;
      announced.current.add(request.pairingId);
      if (permission() === "granted")
        showNotification(
          t("agentRequest.title", { label: request.label }),
          { body: deviceLine(request), tag: request.pairingId },
          () => window.focus(),
        );
    }
  }, [incoming]);

  const [openRequest, setOpenRequest] = useState<IncomingPairing>();
  const next = incoming.find((entry) => !dismissed.has(entry.pairingId));
  if (!openRequest && next) setOpenRequest(next);
  const done = useCallback((pairingId: string) => {
    setDismissed((set) => new Set(set).add(pairingId));
    setOpenRequest(undefined);
  }, []);
  if (!api || !openRequest) return null;
  return (
    <RequestDialog
      key={openRequest.pairingId}
      api={api}
      request={openRequest}
      now={props.now ?? (() => new Date())}
      onDone={() => done(openRequest.pairingId)}
    />
  );
}

const deviceLine = (request: IncomingPairing) =>
  t("agentRequest.device", {
    device: request.device.name,
    os: osName(request.device.os),
  });

function grantSummary(grant: AgentGrant): string {
  return t("agentRequest.grant", {
    access:
      grant.access === "issues"
        ? t("settings.agents.access.issues")
        : t("settings.agents.access.readOnly"),
    projects:
      grant.projectIds === null
        ? t("settings.agents.projects.all")
        : t("settings.agents.projects.some", {
            count: grant.projectIds.length,
          }),
    github: grant.mayPostToGitHub
      ? t("agentRequest.githubOn")
      : t("agentRequest.githubOff"),
  });
}

function RequestDialog(props: {
  api: AgentsApi;
  request: IncomingPairing;
  now: () => Date;
  onDone: () => void;
}) {
  const { api, request } = props;
  const [workspaces, setWorkspaces] = useState<GrantableWorkspace[]>();
  const [grants, setGrants] = useState<Map<string, AgentGrant>>(new Map());
  const [days, setDays] = useState<KeyDays | null>(DEFAULT_KEY_DAYS);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [waitingFor, setWaitingFor] = useState<RenownPage["key"]>("agent");
  const [error, setError] = useState<string>();
  const claimedId = useRef<string>(undefined);
  const claimOnce = async () =>
    (claimedId.current ??= (
      await api.claim({ code: request.code, label: request.label })
    ).pairingId);

  useEffect(() => {
    let current = true;
    api.mine().then(
      (mine) => {
        if (!current) return;
        setWorkspaces(mine.workspaces);
        setGrants(
          new Map(
            mine.workspaces
              .filter((workspace) => workspace.role === "owner")
              .map((workspace) => [workspace.id, newGrant(workspace.id)]),
          ),
        );
      },
      (failure: Error) =>
        current && setError(errorSentence(errorCodeOf(failure))),
    );
    return () => {
      current = false;
    };
  }, [api]);

  const chosen = (workspaces ?? []).flatMap((workspace) => {
    const grant = grants.get(workspace.id);
    return grant ? [{ workspace, grant }] : [];
  });

  async function approve() {
    if (days === null || chosen.length === 0) return;
    setBusy(true);
    setError(undefined);
    try {
      const pairingId = await claimOnce();
      const state = await api.pairing(pairingId);
      if (!state.did) throw new Error(t("settings.agents.expired"));
      await approveAgent(
        api,
        {
          pairingId,
          did: state.did,
          days,
          fingerprint: request.fingerprint,
          grants: chosen.map((entry) => entry.grant),
        },
        { onPage: (page) => setWaitingFor(page.key) },
      );
      toast(t("settings.agents.approved", { label: request.label }));
      props.onDone();
    } catch (failure) {
      setBusy(false);
      setError(reasonOf(failure) ?? t("error.unknown"));
    }
  }

  async function reject() {
    setBusy(true);
    setError(undefined);
    try {
      await api.reject(await claimOnce());
      props.onDone();
    } catch (failure) {
      setBusy(false);
      setError(reasonOf(failure) ?? t("error.unknown"));
    }
  }

  const until =
    days === null
      ? undefined
      : formatDate(
          new Date(props.now().getTime() + days * DAY_MS).toISOString(),
          props.now(),
        );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onDone();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t("agentRequest.title", { label: request.label })}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-col gap-1">
              <span className="flex items-center gap-2 text-foreground">
                <ShieldCheck
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                {deviceLine(request)}
              </span>
              <span
                data-testid="request-fingerprint"
                className="font-mono text-xs"
              >
                {t("settings.myAgents.key", {
                  fingerprint: request.fingerprint,
                })}
              </span>
            </div>
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
          {workspaces === undefined ? null : changing ? (
            <>
              {workspaces.map((workspace) => {
                const grant = grants.get(workspace.id);
                return (
                  <div
                    key={workspace.id}
                    role="group"
                    aria-label={workspace.name}
                    className="flex flex-wrap items-center gap-3 py-1"
                  >
                    <label className="flex min-w-0 flex-1 items-center gap-2">
                      <Checkbox
                        aria-label={workspace.name}
                        checked={grant !== undefined}
                        onCheckedChange={(checked) => {
                          const next = new Map(grants);
                          if (checked === true)
                            next.set(workspace.id, newGrant(workspace.id));
                          else next.delete(workspace.id);
                          setGrants(next);
                        }}
                      />
                      <span className="truncate">{workspace.name}</span>
                    </label>
                    {grant && (
                      <GrantControls
                        grant={grant}
                        projects={workspace.projects}
                        onChange={(next) =>
                          setGrants(new Map(grants).set(next.workspaceId, next))
                        }
                      />
                    )}
                  </div>
                );
              })}
              <div className="flex flex-col gap-1 pt-2">
                <span>{t("settings.agents.keyDays")}</span>
                <KeyDaysPicker days={days} onChange={setDays} />
              </div>
            </>
          ) : (
            <>
              {chosen.length === 0 ? (
                <p className="text-muted-foreground">
                  {t("agentRequest.noWorkspace")}
                </p>
              ) : (
                chosen.map(({ workspace, grant }) => (
                  <p key={workspace.id}>
                    {workspace.name}{" "}
                    <span className="text-muted-foreground">
                      {grantSummary(grant)}
                    </span>
                  </p>
                ))
              )}
              {days !== null && until && (
                <p className="text-muted-foreground">
                  {t("agentRequest.days", {
                    days: keyDaysLabel(days),
                    date: until,
                  })}
                </p>
              )}
              <div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="-ms-2"
                  onClick={() => setChanging(true)}
                >
                  {t("agentRequest.changeAccess")}
                  <ChevronRight aria-hidden />
                </Button>
              </div>
            </>
          )}
        </div>
        {busy && (
          <p role="status" className="text-sm">
            {approvingText(waitingFor)}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void reject()}
          >
            {t("settings.agents.reject")}
          </Button>
          <Button
            type="button"
            disabled={
              busy ||
              workspaces === undefined ||
              chosen.length === 0 ||
              days === null
            }
            onClick={() => void approve()}
          >
            {t("settings.agents.approve")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
