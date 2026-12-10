import { useCallback, useEffect, useState } from "react";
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
import { errorCodeOf, errorSentence } from "../../../lib/errors.js";
import { CompactEmpty } from "../../../shell/empty-state.js";
import { formatDate, formatRelative, t } from "../../../strings/index.js";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useSaveState,
} from "../layout.js";
import { AgentRow } from "./agent-row.js";
import type {
  AgentAccess,
  AgentGrant,
  AgentsApi,
  GrantableWorkspace,
  GrantState,
  MyAgent,
  MyAgents,
  PairingState,
} from "./api.js";

const POLL_MS = 1000;
const RENEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const NO_PROJECT = "none";

const workspaceList = new Intl.ListFormat("en", { type: "conjunction" });

/** The pairing's steps: the form, the code, the request, then an outcome. */
type Pairing =
  | { step: "form" }
  | {
      step: "code";
      pairingId: string;
      code: string;
      label: string;
      names: string[];
      grants: AgentGrant[];
    }
  | {
      step: "request";
      pairingId: string;
      label: string;
      names: string[];
      /** None for a renewal, which keeps every live grant. */
      grants?: AgentGrant[];
      state: PairingState;
      typed: string;
      error?: string;
      busy?: boolean;
    }
  | { step: "done"; message: string };

const grantOf = (grant: GrantState): AgentGrant => ({
  workspaceId: grant.workspaceId,
  access: grant.access,
  mayPostToGitHub: grant.mayPostToGitHub,
  defaultProjectId: grant.defaultProjectId,
});

const newGrant = (workspaceId: string): AgentGrant => ({
  workspaceId,
  access: "issues",
  mayPostToGitHub: false,
  defaultProjectId: null,
});

export type MyAgentsSettingsProps = {
  /** The Switchboard the bridge pairs with. */
  serverUrl: string | undefined;
  api: AgentsApi | undefined;
  now?: () => Date;
};

/**
 * Account → Your agents (10 "Pairing", "Expiry and revocation"): the
 * member's agents with what each may do in every workspace of this
 * Switchboard, pairing a new agent for several workspaces at once, Renew and
 * revoking an agent in one workspace or all of them.
 */
export function MyAgentsSettings(props: MyAgentsSettingsProps) {
  const { api } = props;
  const now = props.now ?? (() => new Date());
  const [data, setData] = useState<MyAgents>();
  const [loadError, setLoadError] = useState<string>();
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [offline, setOffline] = useState(false);
  const { state: saveState, save } = useSaveState();

  const refresh = useCallback(
    () =>
      api?.mine().then(
        (mine) => {
          setData(mine);
          setLoadError(undefined);
        },
        (error: Error) => setLoadError(errorSentence(errorCodeOf(error))),
      ),
    [api],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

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

  async function start(label: string, grants: AgentGrant[]) {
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
      });
    } catch (error) {
      if (errorCodeOf(error as Error) === "NETWORK") setOffline(true);
      else
        setPairing({
          step: "done",
          message: errorSentence(errorCodeOf(error as Error)),
        });
    }
  }

  async function renew(agent: MyAgent) {
    if (!api) return;
    try {
      const opened = await api.open({ agentId: agent.id });
      setPairing({
        step: "request",
        pairingId: opened.pairingId,
        label: agent.label,
        names: agent.grants
          .filter((grant) => grant.revokedAt === null)
          .map((grant) => nameOf(grant.workspaceId)),
        state: {
          status: "requested",
          fingerprint: agent.appKey.slice(-8),
          did: agent.appKey,
        },
        typed: agent.appKey.slice(-8),
      });
    } catch (error) {
      setPairing({
        step: "done",
        message: errorSentence(errorCodeOf(error as Error)),
      });
    }
  }

  async function approve(request: Extract<Pairing, { step: "request" }>) {
    if (!api || !request.state.did) return;
    setPairing({ ...request, busy: true, error: undefined });
    try {
      await api.delegate(request.state.did);
      await api.approve({
        pairingId: request.pairingId,
        fingerprint: request.typed.trim(),
        ...(request.grants ? { grants: request.grants } : {}),
      });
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
        busy: false,
        error:
          code === "NETWORK"
            ? t("settings.agents.offline")
            : errorSentence(code),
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
  return (
    <SettingsPage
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
          {pairing.step === "form" && (
            <PairingForm
              workspaces={workspaces}
              onCancel={() => setPairing(null)}
              onSubmit={(label, grants) => void start(label, grants)}
            />
          )}
          {pairing.step === "code" && (
            <div className="flex flex-col gap-3 text-sm">
              <span className="text-muted-foreground">
                {t("settings.agents.code")}
              </span>
              <code
                data-testid="pairing-code"
                className="font-mono text-2xl tracking-widest"
              >
                {pairing.code}
              </code>
              <span className="text-muted-foreground">
                {t("settings.agents.command")}
              </span>
              <code className="rounded-md bg-muted px-3 py-2 font-mono text-xs">
                {t("settings.agents.pairCommand", {
                  server: props.serverUrl ?? "",
                })}
              </code>
              <span className="text-muted-foreground">
                {t("settings.agents.waiting")}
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
                <p role="status">{t("settings.agents.approving")}</p>
              )}
              {pairing.error && (
                <p role="alert" className="text-destructive">
                  {pairing.error}
                </p>
              )}
              <div className="flex gap-2">
                <Button
                  type="submit"
                  disabled={pairing.busy || pairing.typed.trim().length !== 8}
                >
                  {t("settings.agents.approve")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pairing.busy}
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
          {pairing.step === "done" && (
            <div className="flex items-center justify-between gap-3 text-sm">
              <p role="status">{pairing.message}</p>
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
          props.serverUrl
            ? t("settings.myAgents.server", { server: props.serverUrl })
            : t("settings.myAgents.noServer")
        }
      >
        {loadError && (
          <p role="alert" className="py-4 text-sm text-destructive-text">
            {t("settings.myAgents.loadFailed", { reason: loadError })}
          </p>
        )}
        {data && agents.length === 0 && (
          <CompactEmpty art="empty">
            {t("settings.myAgents.empty")}
          </CompactEmpty>
        )}
        {agents.length > 0 && (
          <ul className="flex flex-col">
            {agents.map((agent) => (
              <AgentEntry
                key={agent.id}
                agent={agent}
                workspaces={workspaces}
                now={now()}
                onRenew={() => void renew(agent)}
                onChange={(grant) => change(agent.id, grant)}
                onRemove={(workspaceIds) => remove(agent.id, workspaceIds)}
              />
            ))}
          </ul>
        )}
      </SettingsGroup>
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
  const renewable =
    live.length > 0 &&
    expires !== undefined &&
    expires - now.getTime() <= RENEW_WINDOW_MS;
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
                t("settings.agents.expires", {
                  when: formatDate(agent.expiresAt, now),
                }),
              ]
            : []),
        ]}
      >
        {renewable && (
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

/** Access, default project and the GitHub switch of one grant. */
function GrantControls(props: {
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
      <Select
        value={grant.defaultProjectId ?? NO_PROJECT}
        onValueChange={(value) =>
          props.onChange({
            ...grant,
            defaultProjectId: value === NO_PROJECT ? null : value,
          })
        }
      >
        <SelectTrigger
          aria-label={t("settings.agents.project")}
          className="w-36"
          size="sm"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_PROJECT}>
            {t("settings.agents.project.none")}
          </SelectItem>
          {props.projects.map((project) => (
            <SelectItem key={project.id} value={project.id}>
              {project.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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

function PairingForm(props: {
  workspaces: GrantableWorkspace[];
  onCancel: () => void;
  onSubmit: (label: string, grants: AgentGrant[]) => void;
}) {
  const { workspaces } = props;
  const [label, setLabel] = useState("");
  const [grants, setGrants] = useState<Map<string, AgentGrant>>(new Map());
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
  return (
    <form
      className="flex flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit(
          label.trim(),
          workspaces.flatMap((workspace) => {
            const grant = grants.get(workspace.id);
            return grant ? [grant] : [];
          }),
        );
      }}
    >
      <SettingsRow
        label={t("settings.agents.label")}
        description={t("settings.agents.labelHint")}
      >
        <Input
          aria-label={t("settings.agents.label")}
          value={label}
          maxLength={80}
          onChange={(event) => setLabel(event.target.value)}
          className="w-full"
        />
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
      <div className="flex gap-2 pt-4">
        <Button
          type="submit"
          disabled={label.trim().length === 0 || grants.size === 0}
        >
          {t("settings.agents.create")}
        </Button>
        <Button type="button" variant="outline" onClick={props.onCancel}>
          {t("settings.agents.cancel")}
        </Button>
      </div>
    </form>
  );
}
