// The GitHub parts of the ticket detail (08 "Ticket detail"): the GitHub
// line with the GitHub issue, its state and the sync state, the conflict banner,
// a publish that waits, and the dialogs of Stop tracking and Link GitHub
// GitHub issue. Push state comes from `GET tickets/:id`; links, conflicts and the
// tracking state come from the document.
import { Ticket } from "document-models/ticket";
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
  type TicketPushState,
} from "../../lib/github-api.js";
import type { TicketAction } from "../../lib/workspace.js";
import { formatRelative, t, type MessageKey } from "../../strings/index.js";
import { permissions, syncModeOf, type TicketScope } from "./scope.js";

type Edit = {
  edit: (
    action: TicketAction,
    options?: { undoable?: boolean; toast?: string },
  ) => Promise<unknown>;
};

/** The ticket's push state, read again whenever the ticket changes. */
export function useTicketPushState(
  scope: TicketScope,
): [TicketPushState | undefined, () => void] {
  const api = useGitHubApi();
  const id = scope.ticket.header.id;
  const revision = scope.ticket.operations.global.length;
  const [state, setState] = useState<TicketPushState>();
  const [tick, setTick] = useState(0);
  const linked =
    scope.ticket.state.global.github !== null ||
    scope.ticket.state.global.publishRequest !== null;
  useEffect(() => {
    if (!api || !linked) return;
    let live = true;
    api.ticketState(id).then(
      (value) => live && setState(value),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, id, linked, revision, tick]);
  return [state, () => setTick((n) => n + 1)];
}

/** The ticket's push state for the parts of the detail that show it. */
export const PushStateContext = createContext<{
  state: TicketPushState | undefined;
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
export function resumeTarget(scope: TicketScope) {
  const github = scope.ticket.state.global.github;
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
export function publishTarget(scope: TicketScope) {
  const repositories = (scope.project?.state.global.repositories ?? []).filter(
    (repository) => repository.syncMode === "TWO_WAY",
  );
  return repositories.find((r) => r.isDefault) ?? repositories[0];
}

const STATE_REASON: Record<string, MessageKey> = {
  completed: "ticket.github.reason.completed",
  not_planned: "ticket.github.reason.notPlanned",
  duplicate: "ticket.github.reason.duplicate",
};

const STOP_REASON: Record<string, MessageKey> = {
  USER: "ticket.github.stopped.USER",
  DELETED: "ticket.github.stopped.DELETED",
  TRANSFERRED: "ticket.github.stopped.TRANSFERRED",
  MISSING: "ticket.github.stopped.MISSING",
  REPOSITORY_REMOVED: "ticket.github.stopped.REPOSITORY_REMOVED",
  DUPLICATE_LINK: "ticket.github.stopped.DUPLICATE_LINK",
};

/** The GitHub line, a waiting publish and the conflict banner. */
export function GitHubNotices(props: {
  scope: TicketScope;
  edit: Edit;
  now?: Date;
}) {
  const { scope, edit } = props;
  const api = useGitHubApi();
  const state = scope.ticket.state.global;
  const github = state.github;
  const { state: push, reload } = useContext(PushStateContext);
  const can = permissions(scope);
  const retry = () =>
    void api?.retry(scope.ticket.header.id).then(reload, () => undefined);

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
            ? t("ticket.github.publishFailed", {
                repo,
                message: push.publish.error,
              })
            : t("ticket.github.publishing", { repo })}
        </span>
        {can.edit && push?.publish?.error && (
          <Button size="sm" variant="ghost" onClick={retry}>
            {t("ticket.github.retry")}
          </Button>
        )}
        {can.edit && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void edit.edit(Ticket.actions.cancelPublish({ at: at() }), {
                undoable: false,
              })
            }
          >
            {t("ticket.github.cancel")}
          </Button>
        )}
      </div>
    );
  }

  const mode = syncModeOf(scope);
  const resume = resumeTarget(scope);
  const pill =
    github.state === "OPEN"
      ? t("ticket.github.state.open")
      : t("ticket.github.state.closed", {
          reason: t(
            STATE_REASON[github.stateReason ?? "completed"] ??
              "ticket.github.reason.completed",
          ),
        });
  let sync: string;
  let action: { label: string; run: () => void } | null = null;
  if (github.tracking === "STOPPED") {
    sync = t("ticket.github.notSyncing", {
      reason: t(
        STOP_REASON[github.stoppedReason ?? "USER"] ??
          "ticket.github.stopped.USER",
      ),
    });
    if (resume && can.edit)
      action = {
        label: t("ticket.github.resume"),
        run: () =>
          void edit.edit(
            Ticket.actions.resumeTracking({
              repositoryId: resume.id,
              at: at(),
            }),
            { undoable: false },
          ),
      };
  } else if (mode === "OFF") sync = t("ticket.github.off");
  else if (mode === "IMPORT") sync = t("ticket.github.import");
  else if (push?.push?.error) {
    sync = t("ticket.github.error", { message: push.push.error });
    action = { label: t("ticket.github.retry"), run: retry };
  } else if (push?.push?.heldFields.length) {
    sync = t(
      push.push.heldReason === "AGENT_AUTOMATION"
        ? "ticket.github.heldAfterAgent"
        : "ticket.github.held",
    );
    action = { label: t("ticket.github.send"), run: retry };
  } else if (push?.push?.rejected.length) {
    sync = push.push.rejected.map((item) => item.message).join(" · ");
    action = { label: t("ticket.github.retry"), run: retry };
  } else if (push?.push?.queued) sync = t("ticket.github.sending");
  else
    sync = t("ticket.github.synced", {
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
export function ConflictBanner(props: { scope: TicketScope; edit: Edit }) {
  const { scope, edit } = props;
  const state = scope.ticket.state.global;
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
      ? "ticket.github.conflict.both"
      : "ticket.github.conflict.title"
    : "ticket.github.conflict.description";
  const resolve = (
    keep: "REMOTE" | "LOCAL" | "MERGED",
    merged?: { title?: string; description?: string },
  ) =>
    void edit.edit(
      Ticket.actions.resolveConflict({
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
            {t("ticket.github.conflict.here")}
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
            {t("ticket.github.conflict.github")}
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
              aria-label={t("ticket.title")}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
          {fields.has("description") && (
            <Textarea
              aria-label={t("ticket.github.conflict.mergedDescription")}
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
                {t("ticket.github.saveMerge")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setMerging(false)}
              >
                {t("ticket.github.cancel")}
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => resolve("REMOTE")}
              >
                {t("ticket.github.keepRemote")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => resolve("LOCAL")}
              >
                {t("ticket.github.keepLocal")}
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
                {t("ticket.github.merge")}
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
  scope: TicketScope;
  edit: Edit;
  onClose: () => void;
}) {
  const github = props.scope.ticket.state.global.github;
  if (!github) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("ticket.github.stop")}</DialogTitle>
          <DialogDescription>
            {t("ticket.github.stopBody", { ref: githubIssueRef(github) })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("ticket.github.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              void props.edit.edit(
                Ticket.actions.stopTracking({ reason: "USER", at: at() }),
                { undoable: false },
              );
              props.onClose();
            }}
          >
            {t("ticket.github.stop")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * **Link GitHub issue** on a native ticket (08 "Linking an existing
 * GitHub issue"): pick an untracked GitHub issue, choose whose title and description to
 * keep, then the Switchboard prepares the link and the client dispatches
 * `LINK_GITHUB_ISSUE`.
 */
export function LinkGitHubIssueDialog(props: {
  scope: TicketScope;
  edit: Edit;
  onClose: () => void;
}) {
  const { scope } = props;
  const api = useGitHubApi();
  const projectId = scope.ticket.state.global.projectId;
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
        Ticket.actions.linkGithubIssue({
          ...(prepared as Parameters<typeof Ticket.actions.linkGithubIssue>[0]),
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
          <DialogTitle>{t("ticket.github.link")}</DialogTitle>
          <DialogDescription>{t("ticket.github.linkBody")}</DialogDescription>
        </DialogHeader>
        <Input
          value={query}
          aria-label={t("ticket.github.linkSearch")}
          placeholder={t("ticket.github.linkSearch")}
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
                  {t("ticket.github.githubIssueNumber", {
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
              {t("ticket.github.keepWhich")}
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
                    ? "ticket.github.keepGitHub"
                    : "ticket.github.keepTicket",
                )}
              </label>
            ))}
          </fieldset>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("ticket.github.cancel")}
          </Button>
          <Button disabled={!snapshot || busy} onClick={() => void link()}>
            {t("ticket.github.linkSubmit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
