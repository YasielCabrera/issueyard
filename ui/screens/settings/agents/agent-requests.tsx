import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
  useRenownUrl,
} from "@powerhousedao/reactor-browser";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../../components/ui/button.js";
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
  AccessFields,
  accessErrors,
  chosenGrants,
  startingAccess,
  type AccessChoice,
} from "./access-fields.js";
import { announceAgentRequest } from "./agent-request-events.js";
import {
  httpAgentsApi,
  type AgentGrant,
  type AgentsApi,
  type GrantableWorkspace,
  type IncomingPairing,
} from "./api.js";
import { approveAgent } from "./approve-agent.js";
import { keyDaysLabel } from "./grant-controls.js";
import {
  accessLabel,
  inOrder,
  postsToGitHub,
  projectsLabel,
} from "./grants.js";
import { approvingText } from "./use-pairing.js";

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

const grantSummary = (
  grant: AgentGrant,
  projects: GrantableWorkspace["projects"],
) =>
  t("agentRequest.grant", {
    access: accessLabel(grant.access),
    projects: projectsLabel(grant.projectIds, projects),
    github: postsToGitHub(grant)
      ? t("agentRequest.githubOn")
      : t("agentRequest.githubOff"),
  });

function RequestDialog(props: {
  api: AgentsApi;
  request: IncomingPairing;
  now: () => Date;
  onDone: () => void;
}) {
  const { api, request } = props;
  const [workspaces, setWorkspaces] = useState<GrantableWorkspace[]>();
  const [access, setAccess] = useState<AccessChoice>(() => startingAccess([]));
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
        const { workspaces } = inOrder(mine);
        setWorkspaces(workspaces);
        setAccess(startingAccess(workspaces));
      },
      (failure: Error) =>
        current && setError(errorSentence(errorCodeOf(failure))),
    );
    return () => {
      current = false;
    };
  }, [api]);

  useEffect(() => announceAgentRequest("opened"), []);

  const { days } = access;
  const grants = chosenGrants(access, workspaces ?? []);

  async function approve() {
    if (days === null || grants.length === 0) return;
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
          grants,
        },
        { onPage: (page) => setWaitingFor(page.key) },
      );
      toast(t("settings.agents.approved", { label: request.label }));
      announceAgentRequest("approved");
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="pe-6 leading-snug wrap-anywhere">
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
        {workspaces && changing && (
          <div className="flex min-w-0 flex-col gap-4">
            <AccessFields
              workspaces={workspaces}
              value={access}
              onChange={setAccess}
              errors={accessErrors(access)}
            />
          </div>
        )}
        {workspaces && !changing && (
          <div className="flex min-w-0 flex-col gap-2 rounded-lg border p-4 text-sm">
            {grants.length === 0 ? (
              <p className="text-muted-foreground">
                {t("agentRequest.noWorkspace")}
              </p>
            ) : (
              grants.map((grant) => {
                const workspace = workspaces.find(
                  (entry) => entry.id === grant.workspaceId,
                );
                return (
                  <p key={grant.workspaceId} className="wrap-anywhere">
                    {workspace?.name}{" "}
                    <span className="text-muted-foreground">
                      {grantSummary(grant, workspace?.projects ?? [])}
                    </span>
                  </p>
                );
              })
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
          </div>
        )}
        {busy && (
          <p role="status" className="text-sm">
            {approvingText(waitingFor)}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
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
              grants.length === 0 ||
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
