// Project settings → Repositories (08 "UI"): the bound repositories with
// their mode, intake status, default, publish switch, connection, last sync
// and error, and Add repository with the binding preview. Changes are the
// admin's own repository operations; the routes only read GitHub.
import { useDispatch } from "../../lib/reactor.js";
import { Project } from "document-models/project";
import { LoaderCircle, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Failure } from "../../components/failure.js";
import { GitHubMark } from "../../components/github-mark.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { Switch } from "../../components/ui/switch.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import {
  useGitHubApi,
  type GitHubApi,
  type PickerRepository,
  type Preview,
  type SyncStatus,
} from "../../lib/github-api.js";
import { paths, useGo } from "../../lib/links.js";
import { syncFailure } from "../../lib/sync-failure.js";
import {
  atLeast,
  type ProjectAction,
  type ProjectDocument,
  type Role,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { useProject, useWorkspace } from "../../lib/workspace-context.js";
import {
  formatDateTime,
  formatRelative,
  t,
  type MessageKey,
} from "../../strings/index.js";
import { SettingsGroup, SettingsPage, useSaveState } from "./layout.js";
import { CompactEmpty } from "../../shell/empty-state.js";

type SyncMode = "OFF" | "IMPORT" | "TWO_WAY";
const MODES: [SyncMode, MessageKey][] = [
  ["TWO_WAY", "github.mode.twoWay"],
  ["IMPORT", "github.mode.import"],
  ["OFF", "github.mode.off"],
];
const INTAKE = new Set(["BACKLOG", "UNSTARTED", "STARTED"]);

export function ProjectRepositoriesRoute() {
  const project = useProject();
  const { workspace, role, slug } = useWorkspace();
  const go = useGo();
  const [, dispatch] = useDispatch(project);
  return (
    <ProjectRepositories
      project={project}
      workspace={workspace}
      role={role}
      dispatch={dispatch}
      api={useGitHubApi()}
      onReconnect={() => go(paths.workspaceSettings(slug, "github"))}
    />
  );
}

export function ProjectRepositories(props: {
  project: ProjectDocument;
  workspace: WorkspaceDocument;
  role: Role | null;
  dispatch: Dispatch<ProjectAction>;
  api: GitHubApi | undefined;
  /** Opens the workspace's GitHub settings, where a connection is renewed. */
  onReconnect?: () => void;
  now?: Date;
}) {
  const { api, project, workspace } = props;
  const p = project.state.global;
  const workspaceId = workspace.header.id;
  const canEdit = atLeast(props.role, "admin");
  const { state, save } = useSaveState();
  const [status, setStatus] = useState<SyncStatus>();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const [switching, setSwitching] = useState<{
    id: string;
    differing: number;
    /** The repository is TWO_WAY already and waits for the answer. */
    pending?: boolean;
  }>();
  const refresh = useCallback(() => {
    api?.status(workspaceId).then(setStatus, () => undefined);
  }, [api, workspaceId]);
  useEffect(refresh, [refresh]);
  const run = (action: ProjectAction) =>
    void save(() => dispatchAsync(props.dispatch, action));
  const update = (id: string, patch: Record<string, unknown>) =>
    run(Project.actions.updateRepository({ id, ...patch, at: at() }));
  const connections = workspace.state.global.githubConnections;
  const intake = p.statuses.filter((status) => INTAKE.has(status.category));
  const now = props.now ?? new Date();
  const changeMode = async (id: string, from: SyncMode, to: SyncMode) => {
    if (to !== "TWO_WAY" || from === "TWO_WAY" || !api)
      return update(id, { syncMode: to });
    const { differing } = await api
      .differences(id)
      .catch(() => ({ differing: 0 }));
    setSwitching({ id, differing });
  };
  return (
    <SettingsPage
      title={t("settings.repositories")}
      description={t("github.repositories.description")}
      save={state}
      action={
        canEdit && (
          <Button
            size="sm"
            onClick={() => setAdding(true)}
            disabled={!api || !connections.length}
          >
            <Plus aria-hidden />
            {t("github.repositories.add")}
          </Button>
        )
      }
    >
      <SettingsGroup
        title={t("github.repositories.bound", { count: p.repositories.length })}
      >
        {p.repositories.length === 0 && (
          <CompactEmpty art="empty">
            {connections.length
              ? t("github.repositories.none")
              : t("github.repositories.connectFirst")}
          </CompactEmpty>
        )}
        <ul className="flex flex-col divide-y">
          {p.repositories.map((repository) => {
            const live = status?.repositories.find(
              (r) => r.repositoryId === repository.id,
            );
            const stored = p.syncStatus.find(
              (s) => s.repositoryId === repository.id,
            );
            const connected = connections.some(
              (c) => c.id === repository.connectionId,
            );
            const error = live?.error ?? stored?.lastError;
            return (
              <li key={repository.id} className="flex flex-col gap-3 py-4">
                <div className="flex items-center gap-2">
                  <GitHubMark className="size-4 shrink-0" />
                  <span className="flex-1 truncate text-sm font-medium">
                    {t("github.repository.name", {
                      owner: repository.owner,
                      name: repository.name,
                    })}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {live?.importing
                      ? t("github.repository.importing", {
                          count: live.importing.imported,
                        })
                      : live?.lastSyncedAt
                        ? t("github.repository.synced", {
                            ago: formatRelative(
                              new Date(live.lastSyncedAt),
                              now,
                            ),
                          })
                        : null}
                  </span>
                  {live?.openGitHubIssueCount != null && (
                    <span className="text-xs text-muted-foreground">
                      {t("github.repository.openGitHubIssues", {
                        count: live.openGitHubIssueCount,
                      })}
                    </span>
                  )}
                  {canEdit && (
                    <>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t("github.repository.syncNow")}
                        onClick={() =>
                          void api?.syncNow(repository.id).then(refresh)
                        }
                      >
                        <RefreshCw aria-hidden />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t("github.repository.remove")}
                        onClick={() => setRemoving(repository.id)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </>
                  )}
                </div>
                {!connected ? (
                  <Failure
                    size="row"
                    role="status"
                    title={t("github.needsConnection")}
                  />
                ) : (
                  error && (
                    <RepositoryFailure
                      error={error}
                      repository={`${repository.owner}/${repository.name}`}
                      ranAt={live?.lastRunAt}
                      onReconnect={canEdit ? props.onReconnect : undefined}
                    />
                  )
                )}
                {live?.modeSwitch === "PENDING" &&
                  repository.syncMode === "TWO_WAY" && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="flex-1">
                        {t("github.modeSwitch.pending")}
                      </span>
                      {canEdit && api && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void api
                              .differences(repository.id)
                              .catch(() => ({ differing: 0 }))
                              .then(({ differing }) =>
                                setSwitching({
                                  id: repository.id,
                                  differing,
                                  pending: true,
                                }),
                              )
                          }
                        >
                          {t("github.modeSwitch.answer")}
                        </Button>
                      )}
                    </div>
                  )}
                {live?.pausedUntil && (
                  <p className="text-xs text-muted-foreground">
                    {t("github.repository.paused", {
                      time: formatRelative(new Date(live.pausedUntil), now),
                    })}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Field label={t("github.repository.mode")}>
                    <Select
                      value={repository.syncMode}
                      disabled={!canEdit}
                      onValueChange={(value) =>
                        void changeMode(
                          repository.id,
                          repository.syncMode,
                          value as SyncMode,
                        )
                      }
                    >
                      <SelectTrigger aria-label={t("github.repository.mode")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {MODES.map(([mode, key]) => (
                          <SelectItem key={mode} value={mode}>
                            {t(key)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label={t("github.repository.intake")}>
                    <Select
                      value={repository.intakeStatusId}
                      disabled={!canEdit}
                      onValueChange={(value) =>
                        update(repository.id, { intakeStatusId: value })
                      }
                    >
                      <SelectTrigger aria-label={t("github.repository.intake")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {intake.map((status) => (
                          <SelectItem key={status.id} value={status.id}>
                            {status.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label={t("github.repository.connection")}>
                    <Select
                      value={connected ? repository.connectionId : ""}
                      disabled={!canEdit}
                      onValueChange={(value) =>
                        update(repository.id, { connectionId: value })
                      }
                    >
                      <SelectTrigger
                        aria-label={t("github.repository.connection")}
                      >
                        <SelectValue
                          placeholder={t("github.chooseConnection")}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {connections.map((connection) => (
                          <SelectItem key={connection.id} value={connection.id}>
                            {connection.accountLogin}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="radio"
                        name={`default-${project.header.id}`}
                        checked={repository.isDefault}
                        disabled={!canEdit}
                        onChange={() =>
                          update(repository.id, { isDefault: true })
                        }
                      />
                      {t("github.repository.default")}
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <Switch
                        checked={repository.publishNewIssues}
                        disabled={!canEdit}
                        onCheckedChange={(checked) =>
                          update(repository.id, { publishNewIssues: checked })
                        }
                      />
                      {t("github.repository.publishNew")}
                    </label>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </SettingsGroup>
      {api && adding && (
        <AddRepositoryDialog
          api={api}
          project={project}
          workspaceId={workspaceId}
          connections={connections}
          onAdd={(action) => run(action)}
          onClose={() => {
            setAdding(false);
            refresh();
          }}
        />
      )}
      <Dialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(undefined)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("github.remove.title")}</DialogTitle>
            <DialogDescription>{t("github.remove.body")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRemoving(undefined)}>
              {t("github.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                run(
                  Project.actions.removeRepository({ id: removing!, at: at() }),
                );
                setRemoving(undefined);
              }}
            >
              {t("github.repository.remove")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!switching}
        onOpenChange={(open) => !open && setSwitching(undefined)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("github.modeSwitch.title")}</DialogTitle>
            <DialogDescription>
              {t("github.modeSwitch.body", {
                count: switching?.differing ?? 0,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            {(["REMOTE", "LOCAL"] as const).map((keep) => (
              <Button
                key={keep}
                variant={keep === "LOCAL" ? "default" : "outline"}
                onClick={() => {
                  const { id, pending } = switching!;
                  setSwitching(undefined);
                  void api
                    ?.modeSwitch(id, keep)
                    .then(() =>
                      pending ? refresh() : update(id, { syncMode: "TWO_WAY" }),
                    );
                }}
              >
                {t(
                  keep === "LOCAL"
                    ? "github.modeSwitch.local"
                    : "github.modeSwitch.remote",
                )}
              </Button>
            ))}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  );
}

/** Why a repository doesn't sync, under its name. */
function RepositoryFailure(props: {
  error: string;
  repository: string;
  ranAt: string | null | undefined;
  onReconnect: (() => void) | undefined;
}) {
  const failure = syncFailure(props.error);
  return (
    <Failure
      size="row"
      role="status"
      title={failure.title}
      text={failure.text}
      details={
        failure.raw === undefined
          ? undefined
          : [
              [t("failure.error"), failure.raw],
              [t("github.syncError.repository"), props.repository],
              [t("failure.time"), props.ranAt && formatDateTime(props.ranAt)],
            ]
      }
      action={
        failure.reconnect &&
        props.onReconnect && (
          <Button
            size="xs"
            variant="outline"
            className="ms-5.5"
            onClick={props.onReconnect}
          >
            <GitHubMark className="size-3.5" />
            {t("github.syncError.action")}
          </Button>
        )
      }
    />
  );
}

function Field(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{props.label}</span>
      {props.children}
    </div>
  );
}

/**
 * Add repository (08 "UI"): a connection, a repository its token reads,
 * the mode, the intake status and the closed-since date, then the label
 * preview and Import. A repository bound before offers to resume its
 * stopped issues.
 */
function AddRepositoryDialog(props: {
  api: GitHubApi;
  project: ProjectDocument;
  workspaceId: string;
  connections: WorkspaceDocument["state"]["global"]["githubConnections"];
  onAdd: (action: ProjectAction) => void;
  onClose: () => void;
}) {
  const { api, project, workspaceId } = props;
  const p = project.state.global;
  const [connectionId, setConnectionId] = useState(
    props.connections[0]?.id ?? "",
  );
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{
    key: string;
    list: PickerRepository[];
  }>();
  const [chosen, setChosen] = useState<PickerRepository>();
  const [mode, setMode] = useState<SyncMode>("TWO_WAY");
  const intake = p.statuses.filter((status) => INTAKE.has(status.category));
  const [intakeId, setIntakeId] = useState(
    intake.find((s) => s.category === "BACKLOG" && s.isDefault)?.id ??
      intake[0]?.id ??
      "",
  );
  const [closedSince, setClosedSince] = useState("");
  const [previewed, setPreviewed] = useState<{ key: string; value: Preview }>();
  const [resume, setResume] = useState(true);
  const [created, setCreated] = useState("");
  const [confirmLarge, setConfirmLarge] = useState(false);
  const listKey = `${connectionId}|${query}`;
  const repositories = found?.key === listKey ? found.list : undefined;
  useEffect(() => {
    if (!connectionId) return;
    api.repositories(workspaceId, connectionId, { query }).then(
      (answer) =>
        setFound({
          key: `${connectionId}|${query}`,
          list: answer.repositories,
        }),
      () => setFound({ key: `${connectionId}|${query}`, list: [] }),
    );
  }, [api, workspaceId, connectionId, query]);
  const previewKey = chosen ? `${connectionId}|${chosen.githubRepoId}` : "";
  const preview = previewed?.key === previewKey ? previewed.value : undefined;
  useEffect(() => {
    if (!chosen) return;
    const key = `${connectionId}|${chosen.githubRepoId}`;
    api.preview(connectionId, chosen.githubRepoId, project.header.id).then(
      (value) => setPreviewed({ key, value }),
      () => undefined,
    );
  }, [api, connectionId, chosen, project.header.id]);
  const connection = props.connections.find((c) => c.id === connectionId);
  const large = (preview?.openGitHubIssues ?? 0) > 1000;
  const createLabels = () => {
    for (const label of preview?.labels.missing ?? [])
      props.onAdd(
        Project.actions.createLabel({
          id: newId(),
          name: label.name,
          color: label.color,
          at: at(),
        }),
      );
    setCreated(previewKey);
  };
  const importNow = async () => {
    if (!chosen || !connection) return;
    if (large && !confirmLarge) {
      setConfirmLarge(true);
      return;
    }
    const id = newId();
    props.onAdd(
      Project.actions.addRepository({
        repository: {
          id,
          host: connection.host,
          owner: chosen.owner,
          name: chosen.name,
          githubRepoId: chosen.githubRepoId,
          connectionId,
          syncMode: mode,
          intakeStatusId: intakeId,
          importClosedSince: closedSince || null,
          isDefault: p.repositories.length === 0,
          publishNewIssues: true,
        },
        at: at(),
      }),
    );
    if (resume && preview?.resumable) {
      // The binding reaches github-sync through the processor; retry until it has.
      for (let attempt = 0; attempt < 10; attempt++) {
        const ok = await api.resumeTracking(id).then(
          () => true,
          () => false,
        );
        if (ok) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    props.onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("github.repositories.add")}</DialogTitle>
          <DialogDescription>{t("github.add.description")}</DialogDescription>
        </DialogHeader>
        <Field label={t("github.repository.connection")}>
          <Select value={connectionId} onValueChange={setConnectionId}>
            <SelectTrigger aria-label={t("github.repository.connection")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {props.connections.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.accountLogin}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Input
          value={query}
          placeholder={t("github.add.search")}
          aria-label={t("github.add.search")}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className="flex max-h-48 flex-col overflow-y-auto rounded-md border">
          {!repositories && (
            <LoaderCircle aria-hidden className="m-3 size-4 animate-spin" />
          )}
          {repositories?.map((repo) => {
            const taken =
              repo.boundToProject &&
              repo.boundToProject.projectId !== project.header.id;
            return (
              <li key={repo.githubRepoId}>
                <button
                  type="button"
                  disabled={!!taken || !repo.githubIssuesEnabled}
                  aria-pressed={chosen?.githubRepoId === repo.githubRepoId}
                  onClick={() => setChosen(repo)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent disabled:opacity-50 aria-pressed:bg-accent"
                >
                  <span className="flex-1 truncate">
                    {t("github.repository.name", {
                      owner: repo.owner,
                      name: repo.name,
                    })}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {taken
                      ? t("github.add.boundElsewhere", {
                          key: repo.boundToProject?.key ?? "",
                        })
                      : !repo.githubIssuesEnabled
                        ? t("github.add.githubIssuesDisabled")
                        : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("github.repository.mode")}>
            <Select
              value={mode}
              onValueChange={(value) => setMode(value as SyncMode)}
            >
              <SelectTrigger aria-label={t("github.repository.mode")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODES.map(([value, key]) => (
                  <SelectItem key={value} value={value}>
                    {t(key)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("github.repository.intake")}>
            <Select value={intakeId} onValueChange={setIntakeId}>
              <SelectTrigger aria-label={t("github.repository.intake")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {intake.map((status) => (
                  <SelectItem key={status.id} value={status.id}>
                    {status.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("github.add.closedSince")}>
            <Input
              type="date"
              value={closedSince}
              aria-label={t("github.add.closedSince")}
              onChange={(event) => setClosedSince(event.target.value)}
            />
          </Field>
        </div>
        {preview && (
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            <div className="flex items-center gap-2">
              <p className="flex-1">
                {t("github.add.labels", {
                  matching: preview.labels.matching,
                  toCreate: preview.labels.toCreate,
                })}
              </p>
              {(preview.labels.missing?.length ?? 0) > 0 &&
                (created === previewKey ? (
                  <span>{t("github.add.labelsCreated")}</span>
                ) : (
                  <Button size="sm" variant="outline" onClick={createLabels}>
                    {t("github.add.createLabels")}
                  </Button>
                ))}
            </div>
            {preview.openGitHubIssues != null && (
              <p>
                {t("github.add.openGitHubIssues", {
                  count: preview.openGitHubIssues,
                })}
              </p>
            )}
            {large && confirmLarge && (
              <p role="alert" className="text-destructive">
                {t("github.add.large", {
                  count: preview.openGitHubIssues ?? 0,
                })}
              </p>
            )}
            {preview.resumable > 0 && (
              <label className="flex items-center gap-2">
                <Switch checked={resume} onCheckedChange={setResume} />
                {t("github.add.resume", { count: preview.resumable })}
              </label>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("github.cancel")}
          </Button>
          <Button
            disabled={!chosen || !intakeId}
            onClick={() => void importNow()}
          >
            {t(
              large && confirmLarge
                ? "github.add.importAnyway"
                : "github.add.import",
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
