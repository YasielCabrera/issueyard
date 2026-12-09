import { Bot } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button.js";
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
import type {
  ProjectDocument,
  Role,
  WorkspaceDocument,
} from "../../../lib/workspace.js";
import { formatDate, formatRelative, t } from "../../../strings/index.js";
import { SettingsGroup, SettingsPage, SettingsRow } from "../layout.js";
import type { AgentsApi, AgentUse, NewPairing, PairingState } from "./api.js";
import { CompactEmpty } from "../../../shell/empty-state.js";

const POLL_MS = 1000;
const RENEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const NO_PROJECT = "none";

type Agent = WorkspaceDocument["state"]["global"]["agents"][number];

/** The dialog's steps: the form, the code, the request, then an outcome. */
type Pairing =
  | { step: "form" }
  | { step: "code"; pairingId: string; code: string; label: string }
  | {
      step: "request";
      pairingId: string;
      label: string;
      state: PairingState;
      typed: string;
      error?: string;
      busy?: boolean;
    }
  | { step: "done"; message: string };

export type AgentsSettingsProps = {
  workspace: WorkspaceDocument;
  projects: ProjectDocument[];
  me: string | undefined;
  role: Role | null;
  /** The owner Switchboard's URL, which the bridge pairs with. */
  serverUrl: string | undefined;
  api: AgentsApi | undefined;
  now?: () => Date;
};

/** Settings → Agents (10 "Pairing", "Expiry and revocation"). */
export function AgentsSettings(props: AgentsSettingsProps) {
  const { workspace, api } = props;
  const global = workspace.state.global;
  const now = props.now ?? (() => new Date());
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [usage, setUsage] = useState<Map<string, string | null>>(new Map());
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!api) return;
    let live = true;
    api
      .usage(workspace.header.id)
      .then((rows: AgentUse[]) => {
        if (live)
          setUsage(new Map(rows.map((row) => [row.id, row.lastUsedAt])));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, workspace.header.id, global.agents.length]);

  const waitingId = pairing?.step === "code" ? pairing.pairingId : undefined;
  const label = pairing?.step === "code" ? pairing.label : "";
  useEffect(() => {
    if (!api || !waitingId) return;
    const timer = setInterval(() => {
      api
        .pairing(waitingId)
        .then((state) => {
          if (state.status === "requested")
            setPairing({
              step: "request",
              pairingId: waitingId,
              label,
              state,
              typed: "",
            });
          else if (state.status === "rejected" || state.status === "expired")
            setPairing({
              step: "done",
              message: t(
                state.status === "expired"
                  ? "settings.agents.expired"
                  : "settings.agents.rejected",
              ),
            });
        })
        .catch(() => setOffline(true));
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [api, waitingId, label]);

  const memberName = (address: string) => {
    const member = global.members.find(
      (entry) => entry.address === address.toLowerCase(),
    );
    return member?.displayName || member?.handle || address;
  };
  const admin = props.role === "owner" || props.role === "admin";

  async function start(input: NewPairing) {
    if (!api) return;
    setOffline(false);
    try {
      const opened = await api.open(workspace.header.id, input);
      setPairing({ step: "code", ...opened, label: input.label });
    } catch (error) {
      if (errorCodeOf(error as Error) === "NETWORK") setOffline(true);
      else
        setPairing({
          step: "done",
          message: errorSentence(errorCodeOf(error as Error)),
        });
    }
  }

  async function renew(agent: Agent) {
    if (!api) return;
    try {
      const opened = await api.open(workspace.header.id, { agentId: agent.id });
      setPairing({
        step: "request",
        pairingId: opened.pairingId,
        label: agent.label,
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
        workspaceId: workspace.header.id,
        pairingId: request.pairingId,
        fingerprint: request.typed.trim(),
      });
      setPairing({
        step: "done",
        message: t("settings.agents.approved", { label: request.label }),
      });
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

  return (
    <SettingsPage
      title={t("settings.agents")}
      description={t("settings.agents.description")}
      action={
        pairing === null ? (
          <Button
            type="button"
            onClick={() => setPairing({ step: "form" })}
            disabled={!api}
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
              projects={props.projects}
              onCancel={() => setPairing(null)}
              onSubmit={(input) => void start(input)}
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
                  slug: global.slug,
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
                  workspace: global.name,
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
      <SettingsGroup title={t("settings.agents.list")}>
        {global.agents.length === 0 ? (
          <CompactEmpty art="empty">{t("settings.agents.empty")}</CompactEmpty>
        ) : (
          <ul className="flex flex-col">
            {global.agents.map((agent) => {
              const mine = agent.onBehalfOf === props.me;
              const expires = agent.expiresAt
                ? Date.parse(agent.expiresAt)
                : undefined;
              const renewable =
                mine &&
                !agent.revokedAt &&
                expires !== undefined &&
                expires - now().getTime() <= RENEW_WINDOW_MS;
              const lastUsed = usage.get(agent.id);
              return (
                <li
                  key={agent.id}
                  data-testid="agent-row"
                  className="flex items-center gap-3 border-b border-border py-3 last:border-0"
                >
                  <Bot
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">
                      {agent.label}
                      {agent.revokedAt && (
                        <span className="text-muted-foreground">
                          {" "}
                          · {t("settings.agents.revoked")}
                        </span>
                      )}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[
                        t("settings.agents.for", {
                          name: memberName(agent.onBehalfOf),
                        }),
                        agent.access === "READ_ONLY"
                          ? t("settings.agents.access.readOnly")
                          : t("settings.agents.access.issues"),
                        lastUsed
                          ? t("settings.agents.lastUsed", {
                              when: formatRelative(new Date(lastUsed), now()),
                            })
                          : t("settings.agents.neverUsed"),
                        ...(agent.expiresAt
                          ? [
                              t("settings.agents.expires", {
                                when: formatDate(agent.expiresAt, now()),
                              }),
                            ]
                          : []),
                      ].join(" · ")}
                    </span>
                  </span>
                  {renewable && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void renew(agent)}
                    >
                      {t("settings.agents.renew")}
                    </Button>
                  )}
                  {!agent.revokedAt && (mine || admin) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        void api?.revoke(workspace.header.id, agent.id)
                      }
                    >
                      {t("settings.agents.revoke")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </SettingsGroup>
    </SettingsPage>
  );
}

function PairingForm(props: {
  projects: ProjectDocument[];
  onCancel: () => void;
  onSubmit: (input: NewPairing) => void;
}) {
  const [label, setLabel] = useState("");
  const [access, setAccess] = useState<NewPairing["access"]>("issues");
  const [project, setProject] = useState(NO_PROJECT);
  const [github, setGithub] = useState(false);
  return (
    <form
      className="flex flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit({
          label: label.trim(),
          access,
          mayPostToGitHub: github,
          defaultProjectId: project === NO_PROJECT ? null : project,
        });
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
          className="w-64"
        />
      </SettingsRow>
      <SettingsRow label={t("settings.agents.access")}>
        <Select
          value={access}
          onValueChange={(value) => setAccess(value as NewPairing["access"])}
        >
          <SelectTrigger
            aria-label={t("settings.agents.access")}
            className="w-40"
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
      </SettingsRow>
      <SettingsRow label={t("settings.agents.project")}>
        <Select value={project} onValueChange={setProject}>
          <SelectTrigger
            aria-label={t("settings.agents.project")}
            className="w-40"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_PROJECT}>
              {t("settings.agents.project.none")}
            </SelectItem>
            {props.projects.map((entry) => (
              <SelectItem key={entry.header.id} value={entry.header.id}>
                {entry.state.global.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow
        label={t("settings.agents.github")}
        description={t("settings.agents.githubHint")}
      >
        <Switch
          aria-label={t("settings.agents.github")}
          checked={github}
          onCheckedChange={setGithub}
        />
      </SettingsRow>
      <div className="flex gap-2 pt-4">
        <Button type="submit" disabled={label.trim().length === 0}>
          {t("settings.agents.create")}
        </Button>
        <Button type="button" variant="outline" onClick={props.onCancel}>
          {t("settings.agents.cancel")}
        </Button>
      </div>
    </form>
  );
}
