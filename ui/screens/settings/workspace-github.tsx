// Settings → GitHub (08 "UI"): the workspace's connections and the Connect
// GitHub dialog. The dialog offers the token sources this Switchboard can
// use in the order of 08 "Token sources": GitHub CLI first, then Sign in
// with GitHub when the Switchboard has an app client id, then a token.
import { LoaderCircle } from "lucide-react";
import { GitHubMark } from "../../components/github-mark.js";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Textarea } from "../../components/ui/textarea.js";
import { newId } from "../../lib/dispatch.js";
import { errorSentence } from "../../lib/errors.js";
import {
  GitHubApiError,
  useGitHubApi,
  useHostedGitHubApi,
  type DeviceStart,
  type GitHubApi,
  type HostedGitHubApi,
  type Grant,
  type GrantSource,
  type LocalAccount,
  type StoredSecret,
  type SyncStatus,
} from "../../lib/github-api.js";
import {
  atLeast,
  type Role,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { formatDate, t, type MessageKey } from "../../strings/index.js";
import { GitHubHosted } from "./github-hosted.js";
import { SettingsGroup, SettingsPage } from "./layout.js";
import { CompactEmpty } from "../../shell/empty-state.js";

const KIND_LABEL: Record<string, MessageKey> = {
  APP_USER: "github.kind.appUser",
  GH_CLI: "github.kind.ghCli",
  PERSONAL_TOKEN: "github.kind.token",
  APP_INSTALLATION: "github.kind.installation",
};

const codeOf = (error: unknown) =>
  error instanceof GitHubApiError ? error.code : "NETWORK";

export function WorkspaceGitHubRoute() {
  const { workspace, role, me } = useWorkspace();
  return (
    <WorkspaceGitHub
      workspace={workspace}
      role={role}
      me={me}
      api={useGitHubApi()}
      hosted={useHostedGitHubApi()}
    />
  );
}

export function WorkspaceGitHub(props: {
  workspace: WorkspaceDocument;
  role: Role | null;
  me: string | undefined;
  api: GitHubApi | undefined;
  /** The hosted Switchboard's routes: the app's installations and webhook URL. */
  hosted?: HostedGitHubApi;
  /** For tests: "now" for the rate-limit time. */
  now?: Date;
}) {
  const { api, workspace } = props;
  const workspaceId = workspace.header.id;
  const [status, setStatus] = useState<SyncStatus>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();
  const refresh = useCallback(() => {
    api?.status(workspaceId).then(setStatus, () => undefined);
  }, [api, workspaceId]);
  useEffect(refresh, [refresh]);
  const admin = atLeast(props.role, "admin");
  const connections = workspace.state.global.githubConnections.filter(
    (connection) => admin || connection.ownerAddress.toLowerCase() === props.me,
  );
  const members = workspace.state.global.members;
  const ownerName = (address: string) => {
    const member = members.find(
      (item) => item.address.toLowerCase() === address.toLowerCase(),
    );
    return member ? (member.displayName ?? member.handle) : address.slice(0, 8);
  };
  const disconnect = async (id: string) => {
    if (!api) return;
    setError(undefined);
    try {
      await api.removeConnection(workspaceId, id);
      refresh();
    } catch (failure) {
      setError(errorSentence(codeOf(failure)));
    }
  };
  return (
    <SettingsPage
      title={t("settings.github")}
      description={t("github.settings.description")}
      action={
        atLeast(props.role, "member") && (
          <Button size="sm" onClick={() => setConnecting(true)} disabled={!api}>
            <GitHubMark />
            {t("github.connect")}
          </Button>
        )
      }
    >
      <SettingsGroup title={t("github.connections")}>
        {connections.length === 0 ? (
          <CompactEmpty art="empty">
            {t("github.connections.none")}
          </CompactEmpty>
        ) : (
          <ul className="flex flex-col">
            {connections.map((connection) => {
              const state = status?.connections.find(
                (item) => item.id === connection.id,
              );
              const canRemove =
                admin || connection.ownerAddress.toLowerCase() === props.me;
              return (
                <li
                  key={connection.id}
                  className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-accent"
                >
                  <GitHubMark className="size-4 shrink-0" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">
                      {connection.accountLogin}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {t("github.connection.detail", {
                        kind: t(
                          KIND_LABEL[connection.kind] ?? "github.kind.token",
                        ),
                        name: ownerName(connection.ownerAddress),
                      })}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {state?.state === "RECONNECT_NEEDED"
                      ? t("github.state.reconnect")
                      : state?.state === "RATE_LIMITED" && state.pausedUntil
                        ? t("github.state.rateLimited", {
                            time: formatDate(
                              new Date(state.pausedUntil),
                              props.now ?? new Date(),
                            ),
                          })
                        : t("github.state.connected")}
                  </span>
                  {canRemove && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void disconnect(connection.id)}
                    >
                      {t("github.disconnect")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
        <p className="pt-2 text-xs text-muted-foreground">
          {t("github.revoke")}
        </p>
      </SettingsGroup>
      {api && props.hosted && admin && (
        <GitHubHosted
          workspaceId={workspaceId}
          api={api}
          hosted={props.hosted}
          connectedLogins={workspace.state.global.githubConnections
            .filter((connection) => connection.kind === "APP_INSTALLATION")
            .map((connection) => connection.accountLogin)}
          onChanged={refresh}
          now={props.now}
        />
      )}
      {api && connecting && (
        <ConnectGitHubDialog
          open={connecting}
          onOpenChange={setConnecting}
          workspaceId={workspaceId}
          api={api}
          deviceFlow={status?.deviceFlow ?? false}
          onConnected={() => {
            setConnecting(false);
            refresh();
          }}
        />
      )}
    </SettingsPage>
  );
}

type Step =
  | { kind: "choose" }
  | { kind: "token" }
  | { kind: "device"; start: DeviceStart }
  | { kind: "installations"; connectionId: string };

/**
 * The Connect GitHub dialog (08 "Token sources", "Fallbacks"). Every way
 * ends in a grant; the dialog then adds the connection and maps the
 * caller's login, both through the index subgraph.
 */
export function ConnectGitHubDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  api: GitHubApi;
  deviceFlow: boolean;
  onConnected: () => void;
}) {
  const { api, workspaceId } = props;
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [accounts, setAccounts] = useState<LocalAccount[]>([]);
  const [secrets, setSecrets] = useState<StoredSecret[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [pasted, setPasted] = useState("");
  // The dialog mounts each time it opens, so its state starts fresh.
  useEffect(() => {
    api.localAccounts(workspaceId).then(setAccounts, () => setAccounts([]));
    api.secrets(workspaceId).then(setSecrets, () => setSecrets([]));
  }, [api, workspaceId]);

  const finish = useCallback(
    async (grant: Promise<Grant>, appUser = false) => {
      setBusy(true);
      setError(undefined);
      try {
        const { grantId } = await grant;
        const id = newId();
        await api.addConnection({ workspaceId, id, grantId });
        await api.setMemberGitHub(workspaceId, id);
        if (appUser) setStep({ kind: "installations", connectionId: id });
        else props.onConnected();
      } catch (failure) {
        setError(errorSentence(codeOf(failure)));
      } finally {
        setBusy(false);
      }
    },
    [api, workspaceId, props],
  );
  const viaGrant = (source: GrantSource) =>
    void finish(api.grant(workspaceId, source));
  const startDevice = async () => {
    setError(undefined);
    try {
      setStep({ kind: "device", start: await api.deviceStart(workspaceId) });
    } catch (failure) {
      setError(errorSentence(codeOf(failure)));
    }
  };

  const ghAccounts = accounts.filter((account) => account.source === "gh-cli");
  const envAccounts = accounts.filter((account) => account.source === "env");
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("github.connect")}</DialogTitle>
          <DialogDescription>
            {t("github.connect.description")}
          </DialogDescription>
        </DialogHeader>
        {step.kind === "choose" && (
          <div className="flex flex-col gap-2">
            {ghAccounts.map((account) => (
              <Button
                key={`${account.host}:${account.login}`}
                disabled={busy}
                onClick={() =>
                  viaGrant({
                    source: "gh-cli",
                    host: account.host,
                    login: account.login!,
                  })
                }
              >
                {t("github.useCli", { login: account.login ?? "" })}
              </Button>
            ))}
            {props.deviceFlow && (
              <Button
                variant={ghAccounts.length ? "outline" : "default"}
                disabled={busy}
                onClick={() => void startDevice()}
              >
                <GitHubMark />
                {t("github.signIn")}
              </Button>
            )}
            <Button variant="ghost" onClick={() => setStep({ kind: "token" })}>
              {t("github.useToken")}
            </Button>
          </div>
        )}
        {step.kind === "token" && (
          <div className="flex flex-col gap-3">
            {envAccounts.map((account) => (
              <Button
                key={account.name}
                variant="outline"
                disabled={busy}
                onClick={() => viaGrant({ source: "env", name: account.name! })}
              >
                {t("github.useEnv", { name: account.name ?? "" })}
              </Button>
            ))}
            {secrets.map((secret) => (
              <Button
                key={secret.secretId}
                variant="outline"
                disabled={busy}
                onClick={() => viaGrant({ secretId: secret.secretId })}
              >
                {t("github.useStored", {
                  login: secret.accountLogin,
                  count: secret.workspaces.length,
                })}
              </Button>
            ))}
            <label className="text-sm" htmlFor="github-token">
              {t("github.paste.label")}
            </label>
            <p className="text-xs text-muted-foreground">
              {t("github.paste.permissions")}
            </p>
            <Textarea
              id="github-token"
              value={pasted}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setPasted(event.target.value)}
            />
            <DialogFooter>
              <Button
                variant="ghost"
                onClick={() => setStep({ kind: "choose" })}
              >
                {t("github.back")}
              </Button>
              <Button
                disabled={busy || !pasted.trim()}
                onClick={() =>
                  void finish(api.pasteToken(workspaceId, pasted.trim()))
                }
              >
                {t("github.paste.connect")}
              </Button>
            </DialogFooter>
          </div>
        )}
        {step.kind === "device" && (
          <DeviceStep
            start={step.start}
            api={api}
            workspaceId={workspaceId}
            onGrant={(grantId) =>
              void finish(Promise.resolve({ grantId, accountLogin: "" }), true)
            }
            onFailed={(key) => setError(t(key))}
          />
        )}
        {step.kind === "installations" && (
          <InstallationsStep
            api={api}
            workspaceId={workspaceId}
            connectionId={step.connectionId}
            onDone={props.onConnected}
          />
        )}
        {busy && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
            {t("github.connecting")}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The code, Copy and open, a countdown, and the poll at the attempt's interval. */
function DeviceStep(props: {
  start: DeviceStart;
  api: GitHubApi;
  workspaceId: string;
  onGrant: (grantId: string) => void;
  onFailed: (key: MessageKey) => void;
}) {
  const { start, api, workspaceId, onGrant, onFailed } = props;
  const [left, setLeft] = useState(() =>
    Math.max(0, Math.round((Date.parse(start.expiresAt) - Date.now()) / 1000)),
  );
  useEffect(() => {
    let stopped = false;
    const timer = setInterval(() => {
      setLeft(
        Math.max(
          0,
          Math.round((Date.parse(start.expiresAt) - Date.now()) / 1000),
        ),
      );
    }, 1000);
    const poll = async () => {
      if (stopped) return;
      try {
        const answer = await api.devicePoll(workspaceId, start.attemptId);
        if (stopped) return;
        if (answer.status === "done" && answer.grantId)
          return onGrant(answer.grantId);
        if (answer.status === "denied") return onFailed("github.device.denied");
        if (answer.status === "expired")
          return onFailed("github.device.expired");
      } catch {
        // A failed poll is tried again at the next interval.
      }
      setTimeout(() => void poll(), Math.max(1, start.interval) * 1000);
    };
    void poll();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [start, api, workspaceId, onGrant, onFailed]);
  const copyAndOpen = () => {
    void navigator.clipboard?.writeText(start.userCode).catch(() => undefined);
    window.open(start.verificationUri, "_blank", "noopener");
  };
  return (
    <div className="flex flex-col items-center gap-3 py-2">
      <p className="text-xs text-muted-foreground">
        {t("github.device.warning")}
      </p>
      <code className="rounded-md bg-muted px-4 py-2 font-mono text-2xl tracking-widest">
        {start.userCode}
      </code>
      <Button onClick={copyAndOpen}>{t("github.device.copyAndOpen")}</Button>
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
        {t("github.device.waiting", {
          minutes: Math.floor(left / 60),
          seconds: String(left % 60).padStart(2, "0"),
        })}
      </p>
    </div>
  );
}

/** The installations an app token reaches; none ends with the install link and Check again. */
function InstallationsStep(props: {
  api: GitHubApi;
  workspaceId: string;
  connectionId: string;
  onDone: () => void;
}) {
  const { api, workspaceId, connectionId } = props;
  const [answer, setAnswer] =
    useState<Awaited<ReturnType<GitHubApi["installations"]>>>();
  const load = useCallback(
    (refresh: boolean) =>
      api
        .installations(workspaceId, connectionId, refresh)
        .then(setAnswer, () => undefined),
    [api, workspaceId, connectionId],
  );
  useEffect(() => void load(false), [load]);
  if (!answer)
    return <LoaderCircle aria-hidden className="mx-auto size-4 animate-spin" />;
  return (
    <div className="flex flex-col gap-3">
      {answer.installations.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {answer.installations.map((item) => (
            <li key={item.installationId}>{item.accountLogin}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">{t("github.installations.none")}</p>
      )}
      <DialogFooter>
        {answer.installLink && (
          <>
            <Button variant="outline" onClick={() => void load(true)}>
              {t("github.installations.checkAgain")}
            </Button>
            <Button
              onClick={() =>
                window.open(answer.installLink!, "_blank", "noopener")
              }
            >
              {t("github.installations.install")}
            </Button>
          </>
        )}
        <Button
          variant={answer.installLink ? "ghost" : "default"}
          onClick={props.onDone}
        >
          {t("github.done")}
        </Button>
      </DialogFooter>
    </div>
  );
}
