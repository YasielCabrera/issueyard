// The GitHub parts of the issue detail (08 "Issue detail"): the GitHub
// line with the GitHub issue, its state and the sync state, the conflict banner,
// a publish that waits, and the dialogs of Stop tracking and Link GitHub
// GitHub issue. Push state comes from `GET issues/:id`; links, conflicts and the
// tracking state come from the document.
import { Issue } from "document-models/issue";
import { createContext, useContext, useEffect, useState } from "react";
import { GitHubMark } from "../../components/github-mark.js";
import { Badge } from "../../components/ui/badge.js";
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
import { Textarea } from "../../components/ui/textarea.js";
import { at, newId } from "../../lib/dispatch.js";
import {
  useGitHubApi,
  type GitHubIssueChoice,
  type GitHubIssueSnapshot,
  type IssuePushState,
} from "../../lib/github-api.js";
import type { IssueAction } from "../../lib/workspace.js";
import { formatRelative, t, type MessageKey } from "../../strings/index.js";
import { pushFailure } from "../../lib/sync-failure.js";
import { permissions, syncModeOf, type IssueScope } from "./scope.js";

type Edit = {
  edit: (
    action: IssueAction,
    options?: { undoable?: boolean; toast?: string },
  ) => Promise<unknown>;
};

/** The issue's push state, read again whenever the issue changes. */
export function useIssuePushState(
  scope: IssueScope,
): [IssuePushState | undefined, () => void] {
  const api = useGitHubApi();
  const id = scope.issue.header.id;
  const revision = scope.issue.operations.global.length;
  const [state, setState] = useState<IssuePushState>();
  const [tick, setTick] = useState(0);
  const linked =
    scope.issue.state.global.github !== null ||
    scope.issue.state.global.publishRequest !== null;
  useEffect(() => {
    if (!api || !linked) return;
    let live = true;
    api.issueState(id).then(
      (value) => live && setState(value),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, id, linked, revision, tick]);
  return [state, () => setTick((n) => n + 1)];
}

/** The issue's push state for the parts of the detail that show it. */
export const PushStateContext = createContext<{
  state: IssuePushState | undefined;
  reload: () => void;
}>({ state: undefined, reload: () => undefined });

/** Whether a comment didn't post because its author has no GitHub connection. */
export function useUnposted(commentId: string): boolean {
  const { state } = useContext(PushStateContext);
  return !!state?.comments.some(
    (item) => item.commentId === commentId && item.unposted,
  );
}

const githubIssueRef = (github: {
  owner: string;
  name: string;
  number: number;
}) => `${github.owner}/${github.name}#${github.number}`;

/** Where Resume tracking points: a binding of the same repository in a mode other than OFF. */
export function resumeTarget(scope: IssueScope) {
  const github = scope.issue.state.global.github;
  if (
    github?.tracking !== "STOPPED" ||
    (github.stoppedReason !== "USER" &&
      github.stoppedReason !== "REPOSITORY_REMOVED")
  )
    return undefined;
  return scope.project?.state.global.repositories.find(
    (repository) =>
      repository.githubRepoId === github.githubRepoId &&
      repository.syncMode !== "OFF",
  );
}

/** The repository Publish to GitHub targets: the default `TWO_WAY` one, else the first. */
export function publishTarget(scope: IssueScope) {
  const repositories = (scope.project?.state.global.repositories ?? []).filter(
    (repository) => repository.syncMode === "TWO_WAY",
  );
  return repositories.find((r) => r.isDefault) ?? repositories[0];
}

const STATE_REASON: Record<string, MessageKey> = {
  completed: "issue.github.reason.completed",
  not_planned: "issue.github.reason.notPlanned",
  duplicate: "issue.github.reason.duplicate",
};

const STOP_REASON: Record<string, MessageKey> = {
  USER: "issue.github.stopped.USER",
  DELETED: "issue.github.stopped.DELETED",
  TRANSFERRED: "issue.github.stopped.TRANSFERRED",
  MISSING: "issue.github.stopped.MISSING",
  REPOSITORY_REMOVED: "issue.github.stopped.REPOSITORY_REMOVED",
  DUPLICATE_LINK: "issue.github.stopped.DUPLICATE_LINK",
};

/** The GitHub line, a waiting publish and the conflict banner. */
export function GitHubNotices(props: {
  scope: IssueScope;
  edit: Edit;
  now?: Date;
}) {
  const { scope, edit } = props;
  const api = useGitHubApi();
  const state = scope.issue.state.global;
  const github = state.github;
  const { state: push, reload } = useContext(PushStateContext);
  const can = permissions(scope);
  const retry = () =>
    void api?.retry(scope.issue.header.id).then(reload, () => undefined);

  if (!github) {
    const request = state.publishRequest;
    if (!request) return null;
    const repository = scope.project?.state.global.repositories.find(
      (r) => r.id === request.repositoryId,
    );
    const repo = repository ? `${repository.owner}/${repository.name}` : "";
    return (
      <div className="flex items-center gap-2 text-xs" role="status">
        <GitHubMark />
        <span className="flex-1">
          {push?.publish?.error
            ? t("issue.github.publishFailed", {
                repo,
                message: pushFailure(push.publish.error),
              })
            : t("issue.github.publishing", { repo })}
        </span>
        {can.edit && push?.publish?.error && (
          <Button size="sm" variant="ghost" onClick={retry}>
            {t("issue.github.retry")}
          </Button>
        )}
        {can.edit && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void edit.edit(Issue.actions.cancelPublish({ at: at() }), {
                undoable: false,
              })
            }
          >
            {t("issue.github.cancel")}
          </Button>
        )}
      </div>
    );
  }

  const mode = syncModeOf(scope);
  const resume = resumeTarget(scope);
  const pill =
    github.state === "OPEN"
      ? t("issue.github.state.open")
      : t("issue.github.state.closed", {
          reason: t(
            STATE_REASON[github.stateReason ?? "completed"] ??
              "issue.github.reason.completed",
          ),
        });
  let sync: string;
  let action: { label: string; run: () => void } | null = null;
  if (github.tracking === "STOPPED") {
    sync = t("issue.github.notSyncing", {
      reason: t(
        STOP_REASON[github.stoppedReason ?? "USER"] ??
          "issue.github.stopped.USER",
      ),
    });
    if (resume && can.edit)
      action = {
        label: t("issue.github.resume"),
        run: () =>
          void edit.edit(
            Issue.actions.resumeTracking({
              repositoryId: resume.id,
              at: at(),
            }),
            { undoable: false },
          ),
      };
  } else if (mode === "OFF") sync = t("issue.github.off");
  else if (mode === "IMPORT") sync = t("issue.github.import");
  else if (push?.push?.error) {
    sync = t("issue.github.error", {
      message: pushFailure(push.push.error),
    });
    action = { label: t("issue.github.retry"), run: retry };
  } else if (push?.push?.heldFields.length) {
    sync = t(
      push.push.heldReason === "AGENT_AUTOMATION"
        ? "issue.github.heldAfterAgent"
        : "issue.github.held",
    );
    action = { label: t("issue.github.send"), run: retry };
  } else if (push?.push?.rejected.length) {
    sync = push.push.rejected.map((item) => item.message).join(" · ");
    action = { label: t("issue.github.retry"), run: retry };
  } else if (push?.push?.queued) sync = t("issue.github.sending");
  else
    sync = t("issue.github.synced", {
      ago: formatRelative(
        new Date(
          (github as { syncedAt?: string | null }).syncedAt ??
            github.remoteUpdatedAt,
        ),
        props.now ?? new Date(),
      ),
    });

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs" role="status">
        <GitHubMark />
        <a
          href={github.url}
          target="_blank"
          rel="noreferrer noopener"
          className="font-medium tabular-nums hover:underline"
        >
          {githubIssueRef(github)}
        </a>
        <Badge variant="outline">{pill}</Badge>
        <span className="flex-1 text-muted-foreground">{sync}</span>
        {action && (can.edit || github.tracking === "STOPPED") && (
          <Button size="sm" variant="ghost" onClick={action.run}>
            {action.label}
          </Button>
        )}
      </div>
      {github.conflict && <ConflictBanner scope={scope} edit={edit} />}
    </>
  );
}

type Remote = { title?: string; description?: string };

/**
 * "Title and description changed here and on GitHub." with GitHub's value
 * beside the local one: Keep GitHub's, Keep mine, or Merge in an editor
 * prefilled with the local text (08 "Conflicts"). Guests can't resolve.
 */
export function ConflictBanner(props: { scope: IssueScope; edit: Edit }) {
  const { scope, edit } = props;
  const state = scope.issue.state.global;
  const conflict = state.github?.conflict;
  const [merging, setMerging] = useState(false);
  const [title, setTitle] = useState(state.title);
  const [description, setDescription] = useState(state.description);
  if (!conflict) return null;
  let remote: Remote = {};
  try {
    remote = JSON.parse(conflict.remote ?? "{}") as Remote;
  } catch {
    remote = {};
  }
  const fields = new Set(conflict.fields);
  const message = fields.has("title")
    ? fields.has("description")
      ? "issue.github.conflict.both"
      : "issue.github.conflict.title"
    : "issue.github.conflict.description";
  const resolve = (
    keep: "REMOTE" | "LOCAL" | "MERGED",
    merged?: { title?: string; description?: string },
  ) =>
    void edit.edit(
      Issue.actions.resolveConflict({
        keep,
        ...(merged ? { merged } : {}),
        revisionId: newId(),
        at: at(),
      }),
      { undoable: false },
    );
  const canResolve = permissions(scope).edit && scope.role !== "guest";
  return (
    <section
      role="alert"
      aria-label={t(message)}
      className="flex flex-col gap-3 rounded-md border border-destructive/40 p-3 text-sm"
    >
      <p className="font-medium">{t(message)}</p>
      <div className="grid grid-cols-2 gap-3 text-xs">
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground">
            {t("issue.github.conflict.here")}
          </span>
          {fields.has("title") && <span>{state.title}</span>}
          {fields.has("description") && (
            <pre className="whitespace-pre-wrap font-sans">
              {state.description}
            </pre>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground">
            {t("issue.github.conflict.github")}
          </span>
          {fields.has("title") && <span>{remote.title}</span>}
          {fields.has("description") && (
            <pre className="whitespace-pre-wrap font-sans">
              {remote.description}
            </pre>
          )}
        </div>
      </div>
      {merging && (
        <div className="flex flex-col gap-2">
          {fields.has("title") && (
            <Input
              aria-label={t("issue.title")}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
          {fields.has("description") && (
            <Textarea
              aria-label={t("issue.github.conflict.mergedDescription")}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          )}
        </div>
      )}
      {canResolve && (
        <div className="flex gap-2">
          {merging ? (
            <>
              <Button
                size="sm"
                onClick={() =>
                  resolve("MERGED", {
                    ...(fields.has("title") ? { title } : {}),
                    ...(fields.has("description") ? { description } : {}),
                  })
                }
              >
                {t("issue.github.saveMerge")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setMerging(false)}
              >
                {t("issue.github.cancel")}
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => resolve("REMOTE")}
              >
                {t("issue.github.keepRemote")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => resolve("LOCAL")}
              >
                {t("issue.github.keepLocal")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setTitle(state.title);
                  setDescription(state.description);
                  setMerging(true);
                }}
              >
                {t("issue.github.merge")}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** Stop tracking (08 "Stop and resume tracking"): asks, then `STOP_TRACKING {reason: USER}`. */
export function StopTrackingDialog(props: {
  scope: IssueScope;
  edit: Edit;
  onClose: () => void;
}) {
  const github = props.scope.issue.state.global.github;
  if (!github) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("issue.github.stop")}</DialogTitle>
          <DialogDescription>
            {t("issue.github.stopBody", { ref: githubIssueRef(github) })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("issue.github.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              void props.edit.edit(
                Issue.actions.stopTracking({ reason: "USER", at: at() }),
                { undoable: false },
              );
              props.onClose();
            }}
          >
            {t("issue.github.stop")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * **Link GitHub issue** on a native issue (08 "Linking an existing
 * GitHub issue"): pick an untracked GitHub issue, choose whose title and description to
 * keep, then the Switchboard prepares the link and the client dispatches
 * `LINK_GITHUB_ISSUE`.
 */
export function LinkGitHubIssueDialog(props: {
  scope: IssueScope;
  edit: Edit;
  onClose: () => void;
}) {
  const { scope } = props;
  const api = useGitHubApi();
  const projectId = scope.issue.state.global.projectId;
  const workspaceId = scope.workspace.header.id;
  const [query, setQuery] = useState("");
  const [githubIssues, setGitHubIssues] = useState<GitHubIssueChoice[]>();
  const [chosen, setChosen] = useState<GitHubIssueChoice>();
  const [snapshot, setSnapshot] = useState<GitHubIssueSnapshot>();
  const [keep, setKeep] = useState<"REMOTE" | "LOCAL">("REMOTE");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!api) return;
    let live = true;
    api.issues(projectId, query).then(
      (list) => live && setGitHubIssues(list),
      () => live && setGitHubIssues([]),
    );
    return () => {
      live = false;
    };
  }, [api, projectId, query]);
  useEffect(() => {
    if (!api || !chosen) return;
    let live = true;
    api.issue(workspaceId, chosen.repositoryId, chosen.number).then(
      (value) => live && setSnapshot(value),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, workspaceId, chosen]);
  const link = async () => {
    if (!api || !chosen) return;
    setBusy(true);
    try {
      const prepared = await api.prepareGitHubIssue(
        workspaceId,
        chosen.repositoryId,
        chosen.number,
      );
      await props.edit.edit(
        Issue.actions.linkGithubIssue({
          ...(prepared as Parameters<typeof Issue.actions.linkGithubIssue>[0]),
          keep,
          revisionId: newId(),
          at: at(),
        }),
        { undoable: false },
      );
      props.onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("issue.github.link")}</DialogTitle>
          <DialogDescription>{t("issue.github.linkBody")}</DialogDescription>
        </DialogHeader>
        <Input
          value={query}
          aria-label={t("issue.github.linkSearch")}
          placeholder={t("issue.github.linkSearch")}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className="flex max-h-48 flex-col overflow-y-auto rounded-md border">
          {(githubIssues ?? []).map((githubIssue) => (
            <li key={`${githubIssue.repositoryId}#${githubIssue.number}`}>
              <button
                type="button"
                aria-pressed={
                  chosen?.repositoryId === githubIssue.repositoryId &&
                  chosen.number === githubIssue.number
                }
                onClick={() => {
                  setSnapshot(undefined);
                  setChosen(githubIssue);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent aria-pressed:bg-accent"
              >
                <span className="tabular-nums text-muted-foreground">
                  {t("issue.github.githubIssueNumber", {
                    number: githubIssue.number,
                  })}
                </span>
                <span className="flex-1 truncate">{githubIssue.title}</span>
              </button>
            </li>
          ))}
        </ul>
        {snapshot && (
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="mb-1 text-xs text-muted-foreground">
              {t("issue.github.keepWhich")}
            </legend>
            {(["REMOTE", "LOCAL"] as const).map((value) => (
              <label key={value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="keep"
                  checked={keep === value}
                  onChange={() => setKeep(value)}
                />
                {t(
                  value === "REMOTE"
                    ? "issue.github.keepGitHub"
                    : "issue.github.keepIssue",
                )}
              </label>
            ))}
          </fieldset>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("issue.github.cancel")}
          </Button>
          <Button disabled={!snapshot || busy} onClick={() => void link()}>
            {t("issue.github.linkSubmit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
