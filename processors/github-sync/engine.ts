/**
 * Inbound sync for one repository (08 "Initial import", "One run",
 * "Applying an issue", "Comments inbound", "Missing, deleted and
 * transferred issues"). The engine reads documents and dispatches as the
 * bot through `EnginePorts`; it never branches on the token's kind.
 */
import { deriveDocumentId } from "@powerhousedao/shared/document-model";
import { generateId, type Action, type PHDocument } from "document-model";
import { generateKeyBetween } from "fractional-indexing";
import { Project } from "../../document-models/project/index.js";
import { Ticket } from "../../document-models/ticket/index.js";
import { ticketPolicy } from "../../document-models/ticket/policy.js";
import type { Clock } from "../shared/index.js";
import {
  commentBodyHash,
  commentMarkerOf,
  descriptionHash,
  parse,
  parseComment,
  publishMarkerOf,
  remoteBodyHash,
  remoteCommentId,
  type BodyContext,
} from "./body.js";
import {
  RateLimited,
  Unauthorized,
  type GitHubClient,
  type GitHubResponse,
} from "./client.js";
import {
  COMMENT_IMPORT_LIMIT,
  COMMENTS_DEEP_GAP_MS,
  COMMENTS_DEEP_MS,
  MAX_PAGES,
  VANISH_INTERVAL_MS,
  VANISHED_READS,
  WATERMARK_OVERLAP_MS,
} from "./config.js";
import { GitHubError } from "./errors.js";
import { sameHost } from "./hosts.js";
import { logGitHub } from "./log.js";
import {
  assigneeFor,
  issueStateOf,
  loginOfAssignee,
  merge,
  stateOfStatus,
  statusForRemote,
  type ApplyRemote,
  type MergeContext,
  type RemoteIssue,
  type SyncBase,
} from "./merge.js";
import type { TokenSources } from "./sources.js";
import type { Binding, SyncTables } from "./tables.js";
import {
  bodyContextOf,
  conflictOf,
  membersOf,
  projectOf,
  ticketOf,
  workspaceOf,
  type ProjectView,
  type RepositoryView,
  type StoredDocument,
  type TicketView,
  type WorkspaceView,
} from "./views.js";

/** A GitHub issue as the list and `GET` return it. */
export type IssueJson = {
  id: number;
  node_id: string;
  number: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  state_reason: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  comments: number;
  user: { login: string; id: number } | null;
  labels: { name: string; color?: string | null }[];
  assignees: { login: string; id: number }[] | null;
  pull_request?: unknown;
};

export type CommentJson = {
  id: number;
  body: string | null;
  html_url: string;
  issue_url: string;
  created_at: string;
  updated_at: string;
  user: { login: string } | null;
};

/** What the engine needs of the host. Tests give it a reactor double. */
export type EnginePorts = {
  clock: Clock;
  read(id: string): Promise<StoredDocument | undefined>;
  /** Dispatches as the bot and waits until the job is readable; false when an action didn't apply. */
  execute(documentId: string, actions: Action[]): Promise<boolean>;
  createInDrive(driveId: string, document: PHDocument): Promise<void>;
  reserveNumbers(
    projectId: string,
    ticketIds: readonly string[],
  ): Promise<unknown>;
  /** The sort keys of the tickets in one status, for the end of a column. */
  sortKeys(projectId: string, statusId: string): Promise<string[]>;
  hostKey(): string | undefined;
  sources: TokenSources;
  attachmentFragments(ids: string[]): Promise<Map<string, string>>;
  /** The ticket a key such as `TL-42` names in the workspace (08 "References"). */
  ticketByKey(
    workspaceId: string,
    projectKey: string,
    number: number,
  ): Promise<string | undefined>;
  /** The tickets that carry a link of this kind and key. */
  ticketsWithLink(kind: string, key: string): Promise<string[]>;
  /** The workspace's pull-request links whose snapshot isn't merged. */
  openPullLinks(
    workspaceId: string,
  ): Promise<{ ticket_id: string; key: string }[]>;
  /** Automation's `suppressPr`: github-sync never writes automation's tables. */
  suppressPr(ticketId: string, key: string): Promise<void>;
};

/** Why a repository didn't run; shown on its row and in `SET_SYNC_STATUS`. */
export const NEEDS_CONNECTION = "Needs a connection";
export const RECONNECT_NEEDED = "Reconnect needed";

export type RepoContext = {
  binding: Binding;
  workspace: WorkspaceView;
  project: ProjectView;
  repository: RepositoryView;
  client: GitHubClient;
};

export type RunOutcome =
  | { kind: "ok" }
  | { kind: "skipped" }
  | { kind: "paused"; until: Date }
  | { kind: "error"; message: string };

const PER_PAGE = 100;
const ISO = (date: Date) => date.toISOString();

export class Engine {
  readonly tables: SyncTables;
  readonly ports: EnginePorts;
  /** Step 3 of a run, the pull-request pass; it runs whatever the sync mode. */
  pullStep: ((context: RepoContext) => Promise<void>) | undefined;

  constructor(tables: SyncTables, ports: EnginePorts) {
    this.tables = tables;
    this.ports = ports;
  }

  // ---- Context ----

  /**
   * The documents and the client for one binding. Null when this
   * Switchboard doesn't own the workspace or the binding is gone; a
   * string when the repository can't run.
   */
  async context(binding: Binding): Promise<RepoContext | string | null> {
    const workspace = workspaceOf(await this.ports.read(binding.workspaceId));
    if (!workspace || workspace.switchboard?.appKey !== this.ports.hostKey())
      return null;
    const project = projectOf(await this.ports.read(binding.projectId));
    const repository = project?.repositories.find(
      (item) => item.id === binding.repositoryId,
    );
    if (!project || !repository) return null;
    const connection = workspace.githubConnections.find(
      (item) => item.id === repository.connectionId,
    );
    if (!connection) return NEEDS_CONNECTION;
    try {
      const client = await this.ports.sources.client(connection.secretRef);
      return { binding, workspace, project, repository, client };
    } catch (error) {
      if (error instanceof Unauthorized) return RECONNECT_NEEDED;
      throw error;
    }
  }

  // ---- One run ----

  /**
   * One run of a repository (08 "One run"): the initial import while it
   * isn't finished, then issues and comments since the watermarks, then
   * the vanished check when it is due. Errors are reported, not thrown.
   */
  async run(
    binding: Binding,
    options: { deep?: boolean } = {},
  ): Promise<RunOutcome> {
    let context: RepoContext | string | null;
    try {
      context = await this.context(binding);
    } catch (error) {
      return this.failed(binding, error);
    }
    if (context === null) return { kind: "skipped" };
    if (typeof context === "string") {
      await this.report(binding, context);
      return { kind: "error", message: context };
    }
    if (context.repository.syncMode === "OFF") {
      try {
        await this.pullStep?.(context);
      } catch (error) {
        if (error instanceof RateLimited)
          return { kind: "paused", until: error.until };
        return this.failed(binding, error);
      }
      return { kind: "skipped" };
    }
    const ids = {
      workspaceId: binding.workspaceId,
      projectId: binding.projectId,
    };
    try {
      await this.tables.setRun(binding.repositoryId, ids, {
        lastRunAt: this.ports.clock.now(),
      });
      const run = await this.tables.run(binding.repositoryId);
      if (run?.importState) {
        const done = await this.importStep(context);
        if (!done) return { kind: "ok" };
      }
      await this.issuesStep(context);
      await this.commentsStep(context);
      await this.pullStep?.(context);
      const vanishedAt = run?.vanishedAt?.getTime() ?? 0;
      if (
        options.deep ||
        this.ports.clock.nowMs() - vanishedAt >= VANISH_INTERVAL_MS
      )
        await this.vanishedStep(context);
      const checkedAt = run?.commentsCheckedAt?.getTime() ?? 0;
      if (this.ports.clock.nowMs() - checkedAt >= COMMENTS_DEEP_MS)
        await this.deepComments(context);
      await this.tables.setRun(binding.repositoryId, ids, {
        lastSyncedAt: this.ports.clock.now(),
        lastError: null,
        errorCount: 0,
      });
      await this.report(binding, null);
      return { kind: "ok" };
    } catch (error) {
      if (error instanceof RateLimited)
        return { kind: "paused", until: error.until };
      return this.failed(binding, error);
    }
  }

  private async failed(binding: Binding, error: unknown): Promise<RunOutcome> {
    const message =
      error instanceof Unauthorized
        ? RECONNECT_NEEDED
        : error instanceof GitHubError
          ? error.message
          : "GitHub sync failed.";
    if (!(error instanceof GitHubError))
      logGitHub(
        "run_failed",
        { repositoryId: binding.repositoryId, error: String(error) },
        "error",
      );
    const run = await this.tables.run(binding.repositoryId);
    await this.tables.setRun(
      binding.repositoryId,
      { workspaceId: binding.workspaceId, projectId: binding.projectId },
      { lastError: message, errorCount: (run?.errorCount ?? 0) + 1 },
    );
    await this.report(binding, message).catch(() => undefined);
    return { kind: "error", message };
  }

  /**
   * `SET_SYNC_STATUS` only when the error appears, changes or clears, so
   * the project document grows neither with polls nor with time (08
   * "Idempotency").
   */
  private async report(binding: Binding, error: string | null): Promise<void> {
    const ids = {
      workspaceId: binding.workspaceId,
      projectId: binding.projectId,
    };
    if (error)
      await this.tables.setRun(binding.repositoryId, ids, { lastError: error });
    const run = await this.tables.run(binding.repositoryId);
    if ((run?.reportedError ?? null) === error) return;
    const applied = await this.ports.execute(binding.projectId, [
      Project.actions.setSyncStatus({
        repositoryId: binding.repositoryId,
        lastError: error,
        lastSyncedAt: run?.lastSyncedAt ? ISO(run.lastSyncedAt) : null,
        openIssueCount: run?.openIssueCount ?? null,
        at: ISO(this.ports.clock.now()),
      }),
    ]);
    if (applied)
      await this.tables.setRun(binding.repositoryId, ids, {
        reportedError: error,
      });
  }

  // ---- Initial import ----

  /** Starts the import of a new binding: the watermarks start at the bind time (08). */
  async beginImport(binding: Binding): Promise<void> {
    await this.tables.setCursor(binding.repositoryId, {
      issues: binding.boundAt,
      comments: binding.boundAt,
    });
    await this.tables.setRun(
      binding.repositoryId,
      { workspaceId: binding.workspaceId, projectId: binding.projectId },
      {
        importState: { phase: "open", page: 1, imported: 0, total: null },
        // The import reads every comment, so the daily re-list starts now.
        commentsCheckedAt: binding.boundAt,
      },
    );
  }

  /**
   * Reads up to ten pages of the import and creates their tickets, oldest
   * issue first. With `importClosedSince` the list is every issue, keeping
   * the open ones and those closed on or after the date, so ticket numbers
   * follow creation order across open and closed issues. True once the
   * last page is done; the progress is kept, so an import resumes after a
   * restart from its last page.
   */
  private async importStep(context: RepoContext): Promise<boolean> {
    const { binding, repository, client } = context;
    const ids = {
      workspaceId: binding.workspaceId,
      projectId: binding.projectId,
    };
    let state = (await this.tables.run(binding.repositoryId))!.importState!;
    const path = `/repos/${repository.owner}/${repository.name}/issues`;
    const closedSince = repository.importClosedSince
      ? Date.parse(`${repository.importClosedSince}T00:00:00Z`)
      : null;
    for (let read = 0; read < MAX_PAGES; read++) {
      const response = this.expect(
        await client.get<IssueJson[]>(path, {
          state: closedSince == null ? "open" : "all",
          sort: "created",
          direction: "asc",
          per_page: PER_PAGE,
          page: state.page,
        }),
      );
      const issues = response.body.filter(
        (issue) =>
          !issue.pull_request &&
          (issue.state === "open" ||
            (closedSince != null &&
              issue.closed_at != null &&
              Date.parse(issue.closed_at) >= closedSince)),
      );
      await this.createTickets(context, issues);
      state = {
        ...state,
        page: state.page + 1,
        imported: state.imported + issues.length,
      };
      const finished = !response.nextPage;
      await this.tables.setRun(binding.repositoryId, ids, {
        importState: finished ? null : state,
      });
      if (finished) return true;
    }
    return false;
  }

  // ---- Issues and comments since the watermarks ----

  private async issuesStep(context: RepoContext): Promise<void> {
    const { binding, repository, client } = context;
    const cursor = await this.tables.cursor(binding.repositoryId);
    const watermark = cursor.issues ?? binding.boundAt;
    const path = `/repos/${repository.owner}/${repository.name}/issues`;
    const since = new Date(watermark.getTime() - WATERMARK_OVERLAP_MS);
    for (let page = 1; page <= MAX_PAGES; page++) {
      const query = {
        state: "all",
        sort: "updated",
        direction: "asc",
        since: githubTime(since),
        per_page: PER_PAGE,
        page,
      };
      const url = urlKey(path, query);
      const response = await client.get<IssueJson[]>(path, query, {
        etag: await this.tables.etag(binding.repositoryId, url),
      });
      if (response.notModified) return;
      const issues = this.expect(response).body;
      for (const issue of issues) {
        if (!issue.pull_request) {
          const finished = await this.applyIssue(context, issue);
          if (!finished) return;
        }
        if (
          Date.parse(issue.updated_at) >
          (await this.watermark(binding, "issues"))
        )
          await this.tables.setCursor(binding.repositoryId, {
            issues: new Date(issue.updated_at),
          });
      }
      await this.tables.setEtag(binding.repositoryId, url, response.etag);
      if (!response.nextPage) return;
    }
  }

  private async commentsStep(context: RepoContext): Promise<void> {
    const { binding, repository, client } = context;
    const cursor = await this.tables.cursor(binding.repositoryId);
    const watermark = cursor.comments ?? binding.boundAt;
    const path = `/repos/${repository.owner}/${repository.name}/issues/comments`;
    const since = new Date(watermark.getTime() - WATERMARK_OVERLAP_MS);
    for (let page = 1; page <= MAX_PAGES; page++) {
      const query = {
        sort: "updated",
        direction: "asc",
        since: githubTime(since),
        per_page: PER_PAGE,
        page,
      };
      const url = urlKey(path, query);
      const response = await client.get<CommentJson[]>(path, query, {
        etag: await this.tables.etag(binding.repositoryId, url),
      });
      if (response.notModified) return;
      for (const comment of this.expect(response).body) {
        const number = Number(/\/issues\/(\d+)$/.exec(comment.issue_url)?.[1]);
        const link = Number.isFinite(number)
          ? await this.tables.link(
              binding.workspaceId,
              binding.githubRepoId,
              number,
            )
          : undefined;
        if (link?.tracking === "TRACKED") {
          const ticket = ticketOf(await this.ports.read(link.ticketId));
          if (ticket?.github?.tracking === "TRACKED")
            await this.applyComment(context, ticket, comment);
        }
        if (
          Date.parse(comment.updated_at) >
          (await this.watermark(binding, "comments"))
        )
          await this.tables.setCursor(binding.repositoryId, {
            comments: new Date(comment.updated_at),
          });
      }
      await this.tables.setEtag(binding.repositoryId, url, response.etag);
      if (!response.nextPage) return;
    }
  }

  private async watermark(binding: Binding, kind: "issues" | "comments") {
    const cursor = await this.tables.cursor(binding.repositoryId);
    return (cursor[kind] ?? binding.boundAt).getTime();
  }

  // ---- Applying an issue ----

  /**
   * One issue version (08 "Applying an issue"). False when the issue is
   * left for the next run, so the watermark doesn't pass it.
   */
  async applyIssue(context: RepoContext, issue: IssueJson): Promise<boolean> {
    const { binding } = context;
    const link = await this.tables.link(
      binding.workspaceId,
      binding.githubRepoId,
      issue.number,
    );
    if (!link) {
      if (!this.imports(context, issue)) return true;
      const marker = publishMarkerOf(issue.body);
      if (marker?.workspaceId === binding.workspaceId)
        return this.adopt(context, issue, marker.ticketId);
      await this.createTickets(context, [issue]);
      return true;
    }
    if (link.tracking === "STOPPED") return true;
    let ticket = ticketOf(await this.ports.read(link.ticketId));
    if (!ticket?.github) {
      // The link row was written and the crash came before the document.
      await this.createTickets(context, [issue]);
      return true;
    }
    if (ticket.github.tracking !== "TRACKED") return true;
    const remote = remoteOf(issue);
    for (let pass = 0; pass < 3; pass++) {
      const project = projectOf(await this.ports.read(binding.projectId))!;
      const merged = merge(
        mergeTicketOf(ticket),
        remote,
        await this.mergeContext(context, project, ticket, issue),
      );
      if (merged.kind === "skip") return true;
      if (merged.kind === "seen") {
        await this.tables.setSeen(
          binding.workspaceId,
          binding.githubRepoId,
          issue.number,
          issue.updated_at,
        );
        return true;
      }
      if (merged.kind === "labels") {
        await this.createLabels(binding.projectId, merged.create);
      } else {
        const actions: Action[] = [];
        const at = ISO(this.ports.clock.now());
        if (merged.setConflict)
          actions.push(
            Ticket.actions.setConflict({
              fields: merged.setConflict.fields,
              remote: merged.setConflict.remote,
              detectedAt: at,
              at,
            }),
          );
        if (merged.applyRemote)
          actions.push(
            await this.applyRemoteAction(
              context,
              ticket,
              issue,
              merged.applyRemote,
            ),
          );
        if (
          merged.applyRemote?.state === "OPEN" &&
          ticket.github.state === "CLOSED" &&
          ticket.archivedAt
        )
          actions.push(Ticket.actions.restore({ at }));
        for (const action of actions)
          await this.ports.execute(ticket.id, [action]);
      }
      ticket = ticketOf(await this.ports.read(ticket.id));
      if (!ticket?.github) return true;
    }
    return false;
  }

  /**
   * Step 5 of a push (08 "Push queue"): the `PATCH` response read as a
   * remote version of the fields the push didn't send. The pushed fields
   * count as agreed at GitHub's values, so only the others merge. True
   * when nothing is left unmerged: the merge found nothing, raised a
   * conflict, or applied with every guard holding.
   */
  async mergeResponse(
    context: RepoContext,
    ticketId: string,
    issue: IssueJson,
    pushed: Partial<SyncBase>,
  ): Promise<boolean> {
    const { binding } = context;
    for (let pass = 0; pass < 3; pass++) {
      const ticket = ticketOf(await this.ports.read(ticketId));
      if (!ticket?.github) return false;
      const project = projectOf(await this.ports.read(binding.projectId))!;
      const local = mergeTicketOf(ticket);
      local.github.base = { ...local.github.base, ...pushed };
      const merged = merge(
        local,
        remoteOf(issue),
        await this.mergeContext(context, project, ticket, issue),
      );
      if (merged.kind === "skip") return true;
      if (merged.kind === "seen") {
        await this.tables.setSeen(
          binding.workspaceId,
          binding.githubRepoId,
          issue.number,
          issue.updated_at,
        );
        return true;
      }
      if (merged.kind === "labels") {
        await this.createLabels(binding.projectId, merged.create);
        continue;
      }
      const at = ISO(this.ports.clock.now());
      if (merged.setConflict)
        await this.ports.execute(ticketId, [
          Ticket.actions.setConflict({
            fields: merged.setConflict.fields,
            remote: merged.setConflict.remote,
            detectedAt: at,
            at,
          }),
        ]);
      if (!merged.applyRemote) return true;
      await this.ports.execute(ticketId, [
        await this.applyRemoteAction(
          context,
          ticket,
          issue,
          merged.applyRemote,
        ),
      ]);
      const after = ticketOf(await this.ports.read(ticketId));
      return (
        !!after?.github &&
        Date.parse(after.github.remoteUpdatedAt) ===
          Date.parse(issue.updated_at)
      );
    }
    return false;
  }

  /**
   * "Replace local values with GitHub's" (08 "Sync modes"): reads the issue
   * and merges it as if the ticket had not changed since `base`, so every
   * differing field takes GitHub's value and `base` follows.
   */
  async takeRemote(context: RepoContext, ticket: TicketView): Promise<void> {
    const { repository, client, binding } = context;
    const response = await client.get<IssueJson>(
      `/repos/${repository.owner}/${repository.name}/issues/${ticket.github!.number}`,
      undefined,
      { budget: "interactive" },
    );
    const issue = this.expect(response).body;
    for (let pass = 0; pass < 3; pass++) {
      const current = ticketOf(await this.ports.read(ticket.id));
      if (!current?.github) return;
      const project = projectOf(await this.ports.read(binding.projectId))!;
      const mergeContext = {
        ...(await this.mergeContext(context, project, current, issue)),
        seenUpdatedAt: null,
      };
      const local = mergeTicketOf(current);
      const members = membersOf(context.workspace);
      local.github.base = {
        title: current.title,
        bodyHash: descriptionHash(current.description, mergeContext.body),
        labels: current.labelIds.flatMap(
          (id) => project.labels.find((l) => l.id === id)?.name ?? [],
        ),
        assignees: current.assignees.flatMap(
          (a) => loginOfAssignee(a, members) ?? [],
        ),
        state: stateOfStatus(current.statusId, project.statuses),
      };
      local.github.remoteUpdatedAt = new Date(0).toISOString();
      const merged = merge(local, remoteOf(issue), mergeContext);
      if (merged.kind === "labels") {
        await this.createLabels(binding.projectId, merged.create);
        continue;
      }
      if (merged.kind === "dispatch" && merged.applyRemote)
        await this.ports.execute(ticket.id, [
          await this.applyRemoteAction(
            context,
            current,
            issue,
            merged.applyRemote,
          ),
        ]);
      return;
    }
  }

  private imports(context: RepoContext, issue: IssueJson): boolean {
    if (issue.state === "open") return true;
    if (Date.parse(issue.created_at) >= context.binding.boundAt.getTime())
      return true;
    const since = context.repository.importClosedSince;
    return (
      !!since &&
      !!issue.closed_at &&
      Date.parse(issue.closed_at) >= Date.parse(`${since}T00:00:00Z`)
    );
  }

  private async mergeContext(
    context: RepoContext,
    project: ProjectView,
    ticket: TicketView,
    issue: IssueJson,
  ): Promise<MergeContext> {
    return {
      mode: context.repository.syncMode,
      labels: project.labels,
      statuses: project.statuses,
      members: membersOf(context.workspace),
      body: await this.bodyContext(
        context.workspace,
        issue.body,
        ticket.description,
      ),
      seenUpdatedAt: await this.tables.seen(
        context.binding.workspaceId,
        context.binding.githubRepoId,
        issue.number,
      ),
    };
  }

  /** A body context with the `attachment_links` rows the bodies name, loaded. */
  async bodyContext(
    workspace: WorkspaceView,
    ...bodies: (string | null | undefined)[]
  ): Promise<BodyContext> {
    const ids = bodies.flatMap((body) =>
      [
        ...(body ?? "").matchAll(
          /<!-- ticket-landia:file=([A-Za-z0-9_-]+) -->/g,
        ),
      ].map((match) => match[1]),
    );
    const fragments = ids.length
      ? await this.ports.attachmentFragments(ids)
      : new Map<string, string>();
    return bodyContextOf(workspace, (id) => fragments.get(id));
  }

  private async applyRemoteAction(
    context: RepoContext,
    ticket: TicketView,
    issue: IssueJson,
    apply: ApplyRemote,
  ): Promise<Action> {
    const at = ISO(this.ports.clock.now());
    const github = ticket.github!;
    const { owner, name } = context.repository;
    return Ticket.actions.applyRemote({
      remoteUpdatedAt: issue.updated_at,
      state: apply.state,
      stateReason: apply.stateReason,
      ...(github.owner !== owner || github.name !== name
        ? { owner, name, url: issue.html_url }
        : {}),
      ...(apply.title ? { title: apply.title } : {}),
      ...(apply.description ? { description: apply.description } : {}),
      ...(apply.status
        ? {
            status: {
              ...apply.status,
              sortKey: await this.endOfColumn(
                ticket.projectId,
                apply.status.statusId,
              ),
            },
          }
        : {}),
      addLabelIds: apply.addLabelIds,
      removeLabelIds: apply.removeLabelIds,
      addAssignees: apply.addAssignees,
      removeAssignees: apply.removeAssignees,
      base: apply.base,
      at,
    });
  }

  private async endOfColumn(projectId: string, statusId: string, after = 0) {
    const keys = (await this.ports.sortKeys(projectId, statusId)).sort();
    let key = generateKeyBetween(keys.at(-1) ?? null, null);
    for (let i = 0; i < after; i++) key = generateKeyBetween(key, null);
    return key;
  }

  async createLabels(
    projectId: string,
    labels: { name: string; color: string }[],
  ): Promise<void> {
    const at = ISO(this.ports.clock.now());
    for (const label of labels)
      await this.ports.execute(projectId, [
        Project.actions.createLabel({
          id: generateId(),
          name: label.name.slice(0, 50),
          color: /^#[0-9a-fA-F]{6}$/.test(label.color)
            ? label.color
            : "#ededed",
          at,
        }),
      ]);
  }

  // ---- Creating tickets ----

  /**
   * Creates the tickets of issues the link table doesn't know, in issue
   * order (08 "Creating a ticket"). Each ticket's id derives from its
   * issue, the link row is written first, and an existing document is
   * completed rather than created again, so a crash anywhere in between
   * leaves no duplicate.
   */
  async createTickets(
    context: RepoContext,
    issues: IssueJson[],
  ): Promise<void> {
    const { binding, workspace } = context;
    let project = projectOf(await this.ports.read(binding.projectId))!;
    const missing = uniqueLabels(issues).filter(
      (label) =>
        !project.labels.some(
          (known) => known.name.toLowerCase() === label.name.toLowerCase(),
        ),
    );
    if (missing.length) {
      await this.createLabels(
        binding.projectId,
        missing.map((label) => ({
          name: label.name,
          color: `#${(label.color || "ededed").replace(/^#/, "")}`,
        })),
      );
      project = projectOf(await this.ports.read(binding.projectId))!;
    }
    const drafts: { issue: IssueJson; document: PHDocument }[] = [];
    for (const issue of issues) {
      const existing = await this.tables.link(
        binding.workspaceId,
        binding.githubRepoId,
        issue.number,
      );
      if (existing && existing.tracking === "STOPPED") continue;
      const document = this.draftTicket(workspace, binding, issue);
      const ticketId = existing?.ticketId ?? document.header.id;
      await this.tables.putLink({
        workspaceId: binding.workspaceId,
        githubRepoId: binding.githubRepoId,
        number: issue.number,
        ticketId,
        projectId: binding.projectId,
        tracking: "TRACKED",
        stoppedReason: null,
      });
      const stored = await this.ports.read(ticketId);
      const ticket = ticketOf(stored);
      if (ticket?.github) continue;
      if (ticket) {
        await this.ports.execute(ticketId, [
          await this.linkAction(context, project, issue, ticket),
        ]);
        continue;
      }
      if (!stored) drafts.push({ issue, document });
    }
    if (!drafts.length) return;
    await this.ports.reserveNumbers(
      binding.projectId,
      drafts.map((draft) => draft.document.header.id),
    );
    const driveId = workspace.projects.find(
      (entry) => entry.projectId === binding.projectId,
    )?.driveId;
    if (!driveId)
      throw new GitHubError("PROJECT_NOT_FOUND", "The project has no drive.");
    const offsets = new Map<string, number>();
    for (const { issue, document } of drafts) {
      const statusId = this.statusOfNew(context, project, issue);
      const offset = offsets.get(statusId) ?? 0;
      offsets.set(statusId, offset + 1);
      await this.ports.createInDrive(driveId, document);
      const ticketId = document.header.id;
      const init = await this.initAction(
        context,
        project,
        issue,
        statusId,
        offset,
      );
      await this.ports.execute(ticketId, [init]);
      const ticket = ticketOf(await this.ports.read(ticketId));
      if (!ticket) continue;
      await this.ports.execute(ticketId, [
        await this.linkAction(context, project, issue, ticket),
      ]);
      if (issue.comments > 0)
        await this.importComments(context, ticketId, issue);
    }
  }

  private draftTicket(
    workspace: WorkspaceView,
    binding: Binding,
    issue: IssueJson,
  ): PHDocument {
    const document = Ticket.utils.createDocument() as unknown as PHDocument;
    const createdAt = new Date(issue.created_at).toISOString();
    const nonce = `github-${binding.workspaceId}-${binding.githubRepoId}-${issue.number}`;
    const header = document.header as PHDocument["header"] & {
      sig: { nonce: string };
    };
    header.createdAtUtcIso = createdAt;
    header.lastModifiedAtUtcIso = createdAt;
    header.sig.nonce = nonce;
    header.name = issue.title.slice(0, 200);
    header.id = deriveDocumentId({
      documentType: header.documentType,
      createdAtUtcIso: createdAt,
      nonce,
      protocolVersions: header.protocolVersions ?? {},
    });
    (document.state as { auth?: unknown }).auth = ticketPolicy(
      workspace.rosters,
      workspace.switchboard.address ?? "",
    );
    return document;
  }

  private statusOfNew(
    context: RepoContext,
    project: ProjectView,
    issue: IssueJson,
  ): string {
    if (issue.state === "open") return context.repository.intakeStatusId;
    return (
      statusForRemote(
        { state: "closed", stateReason: issue.state_reason },
        project.statuses,
        context.repository.intakeStatusId,
      ) ?? context.repository.intakeStatusId
    );
  }

  private async initAction(
    context: RepoContext,
    project: ProjectView,
    issue: IssueJson,
    statusId: string,
    offset: number,
  ): Promise<Action> {
    const members = membersOf(context.workspace);
    const body = await this.bodyContext(context.workspace, issue.body);
    return Ticket.actions.initTicket({
      projectId: project.id,
      title: issue.title.trim() || `#${issue.number}`,
      description: parse(issue.body, body),
      revisionId: generateId(),
      statusId,
      sortKey: await this.endOfColumn(project.id, statusId, offset),
      priority: "NONE",
      source: "GITHUB",
      labelIds: labelIdsOf(issue, project),
      assignees: (issue.assignees ?? [])
        .slice(0, 10)
        .map((login) => assigneeFor(login, members)),
      createdAt: new Date(issue.created_at).toISOString(),
      createdBy: {
        address: context.workspace.switchboard.address,
        appKey: context.workspace.switchboard.appKey,
        githubLogin: issue.user?.login ?? null,
      },
      at: ISO(this.ports.clock.now()),
    });
  }

  async linkAction(
    context: RepoContext,
    project: ProjectView,
    issue: IssueJson,
    ticket: TicketView,
  ): Promise<Action> {
    const { binding, repository } = context;
    const body = await this.bodyContext(context.workspace, issue.body);
    return Ticket.actions.linkIssue({
      repositoryId: repository.id,
      githubRepoId: binding.githubRepoId,
      owner: repository.owner,
      name: repository.name,
      number: issue.number,
      nodeId: issue.node_id,
      url: issue.html_url,
      state: issueStateOf(issue),
      stateReason: issue.state_reason,
      author: issue.user?.login ?? null,
      remoteUpdatedAt: issue.updated_at,
      base: {
        title: issue.title,
        bodyHash: remoteBodyHash(issue.body, body),
        labels: issue.labels.map((label) => label.name),
        assignees: (issue.assignees ?? []).map((login) => login.login),
        state: issueStateOf(issue),
      },
      keep: "LOCAL",
      remote: {
        title: ticket.title,
        description: ticket.description,
        labelIds: labelIdsOf(issue, project),
        assignees: ticket.assignees,
        statusId: ticket.statusId,
      },
      at: ISO(this.ports.clock.now()),
    });
  }

  /** A published ticket's issue, found by its marker before `LINK_ISSUE` landed (08 "Publishing"). */
  private async adopt(
    context: RepoContext,
    issue: IssueJson,
    ticketId: string,
  ): Promise<boolean> {
    const ticket = ticketOf(await this.ports.read(ticketId));
    if (
      !ticket ||
      ticket.projectId !== context.binding.projectId ||
      ticket.github
    )
      return true;
    await this.tables.putLink({
      workspaceId: context.binding.workspaceId,
      githubRepoId: context.binding.githubRepoId,
      number: issue.number,
      ticketId,
      projectId: context.binding.projectId,
      tracking: "TRACKED",
      stoppedReason: null,
    });
    const project = projectOf(
      await this.ports.read(context.binding.projectId),
    )!;
    await this.ports.execute(ticketId, [
      await this.linkAction(context, project, issue, ticket),
    ]);
    return true;
  }

  // ---- Comments inbound ----

  private async importComments(
    context: RepoContext,
    ticketId: string,
    issue: IssueJson,
  ): Promise<void> {
    const { repository, client } = context;
    const path = `/repos/${repository.owner}/${repository.name}/issues/${issue.number}/comments`;
    let ticket = ticketOf(await this.ports.read(ticketId));
    let read = 0;
    for (let page = 1; ticket && read < COMMENT_IMPORT_LIMIT; page++) {
      const response = this.expect(
        await client.get<CommentJson[]>(path, { per_page: PER_PAGE, page }),
      );
      for (const comment of response.body.slice(
        0,
        COMMENT_IMPORT_LIMIT - read,
      )) {
        await this.applyComment(context, ticket, comment);
        read += 1;
      }
      if (!response.nextPage) break;
      ticket = ticketOf(await this.ports.read(ticketId));
    }
  }

  /** One remote comment (08 "Comments inbound"). */
  async applyComment(
    context: RepoContext,
    ticket: TicketView,
    comment: CommentJson,
  ): Promise<void> {
    const { binding, workspace } = context;
    const body = comment.body ?? "";
    const hash = commentBodyHash(body);
    const at = ISO(this.ports.clock.now());
    const known = ticket.comments.find(
      (item) => item.github?.commentId === comment.id,
    );
    const map = {
      workspaceId: binding.workspaceId,
      githubRepoId: binding.githubRepoId,
      githubCommentId: comment.id,
      ticketId: ticket.id,
    };
    const parsed = async () =>
      parseComment(body, await this.bodyContext(workspace, body));
    if (known) {
      await this.tables.putComment({ ...map, commentId: known.id });
      if (known.github!.syncedBodyHash === hash || known.deletedAt) return;
      await this.ports.execute(ticket.id, [
        Ticket.actions.applyRemoteCommentEdit({
          id: known.id,
          body: await parsed(),
          syncedBodyHash: hash,
          at,
        }),
      ]);
      return;
    }
    const github = {
      commentId: comment.id,
      url: comment.html_url,
      authorLogin: comment.user?.login ?? "ghost",
      syncedBodyHash: hash,
    };
    const marker = commentMarkerOf(body);
    const local =
      marker?.workspaceId === binding.workspaceId
        ? ticket.comments.find(
            (item) => item.id === marker.commentId && !item.github,
          )
        : undefined;
    if (local) {
      await this.ports.execute(ticket.id, [
        Ticket.actions.markPushed({
          remoteUpdatedAt: ticket.github!.remoteUpdatedAt,
          comment: { id: local.id, github },
          at,
        }),
      ]);
      await this.tables.putComment({ ...map, commentId: local.id });
      return;
    }
    const id = remoteCommentId(binding.githubRepoId, comment.id);
    await this.ports.execute(ticket.id, [
      Ticket.actions.importRemoteComment({
        id,
        body: await parsed(),
        internal: false,
        github,
        at: new Date(comment.created_at).toISOString(),
      }),
    ]);
    await this.tables.putComment({ ...map, commentId: id });
  }

  // ---- Ticket Refresh ----

  /**
   * **Refresh** on a ticket: reads the issue and all its comments now,
   * which also finds comments deleted on GitHub (08 "Comments inbound").
   */
  async refreshTicket(context: RepoContext, ticketId: string): Promise<void> {
    const ticket = ticketOf(await this.ports.read(ticketId));
    if (!ticket?.github || ticket.github.tracking !== "TRACKED") return;
    const { repository, client } = context;
    const path = `/repos/${repository.owner}/${repository.name}/issues/${ticket.github.number}`;
    const issue = await client.get<IssueJson>(path, undefined, {
      budget: "interactive",
    });
    if (issue.status === 200) await this.applyIssue(context, issue.body);
    else return this.vanished(context, ticket, issue);
    await this.relistComments(context, ticketId, "interactive");
  }

  /**
   * The deep check of 08 "Comments inbound": once a day, re-lists the
   * comments of each tracked open issue, one conditional request a second,
   * which finds the comments deleted on GitHub.
   */
  private async deepComments(context: RepoContext): Promise<void> {
    const { binding } = context;
    let first = true;
    for (const link of await this.tables.linksOfRepo(
      binding.workspaceId,
      binding.githubRepoId,
    )) {
      if (link.tracking !== "TRACKED") continue;
      const ticket = ticketOf(await this.ports.read(link.ticketId));
      if (
        ticket?.github?.tracking !== "TRACKED" ||
        ticket.github.state !== "OPEN"
      )
        continue;
      if (!first)
        await new Promise<void>((resolve) =>
          this.ports.clock.after(COMMENTS_DEEP_GAP_MS, resolve),
        );
      first = false;
      await this.relistComments(context, ticket.id, "background");
    }
    await this.tables.setRun(
      binding.repositoryId,
      { workspaceId: binding.workspaceId, projectId: binding.projectId },
      { commentsCheckedAt: this.ports.clock.now() },
    );
  }

  /**
   * Lists every comment of a tracked issue, applies each, and marks the
   * synced ones the list lacks as deleted. A conditional first page that
   * answers `304` means nothing changed.
   */
  private async relistComments(
    context: RepoContext,
    ticketId: string,
    budget: "interactive" | "background",
  ): Promise<void> {
    const ticket = ticketOf(await this.ports.read(ticketId));
    if (!ticket?.github) return;
    const { repository, client, binding } = context;
    const path = `/repos/${repository.owner}/${repository.name}/issues/${ticket.github.number}/comments`;
    const seen = new Set<number>();
    for (let page = 1; page <= MAX_PAGES; page++) {
      const query = { per_page: PER_PAGE, page };
      const url = urlKey(path, query);
      const response = await client.get<CommentJson[]>(path, query, {
        budget,
        etag:
          budget === "background"
            ? await this.tables.etag(binding.repositoryId, url)
            : null,
      });
      if (response.notModified) {
        if (page === 1) return;
        for (const comment of ticketOf(await this.ports.read(ticketId))!
          .comments)
          if (comment.github) seen.add(comment.github.commentId);
        break;
      }
      this.expect(response);
      await this.tables.setEtag(binding.repositoryId, url, response.etag);
      const current = ticketOf(await this.ports.read(ticketId))!;
      for (const comment of response.body) {
        seen.add(comment.id);
        await this.applyComment(context, current, comment);
      }
      if (!response.nextPage) break;
    }
    const after = ticketOf(await this.ports.read(ticketId))!;
    const at = ISO(this.ports.clock.now());
    for (const comment of after.comments)
      if (
        comment.github &&
        !comment.deletedAt &&
        !seen.has(comment.github.commentId)
      )
        await this.ports.execute(ticketId, [
          Ticket.actions.applyRemoteCommentDelete({ id: comment.id, at }),
        ]);
  }

  // ---- Missing, deleted and transferred issues ----

  /**
   * Every 6 h and after **Sync now**: lists the open issues and reads each
   * tracked open ticket's issue that the list lacks, at most 50 per run
   * (08 "Missing, deleted and transferred issues").
   */
  private async vanishedStep(context: RepoContext): Promise<void> {
    const { binding, repository, client } = context;
    const path = `/repos/${repository.owner}/${repository.name}/issues`;
    const open = new Set<number>();
    let changed = false;
    let count = 0;
    for (let page = 1; page <= 100; page++) {
      const query = { state: "open", per_page: PER_PAGE, page };
      const url = urlKey(path, query);
      const response = await client.get<IssueJson[]>(path, query, {
        etag: await this.tables.etag(binding.repositoryId, url),
      });
      if (response.notModified) {
        // An unchanged page; a later page can still have changed.
        if (
          !(await this.tables.etag(
            binding.repositoryId,
            urlKey(path, { ...query, page: page + 1 }),
          ))
        )
          break;
        continue;
      }
      changed = true;
      for (const issue of this.expect(response).body)
        if (!issue.pull_request) {
          open.add(issue.number);
          count += 1;
        }
      await this.tables.setEtag(binding.repositoryId, url, response.etag);
      if (!response.nextPage) break;
    }
    const ids = {
      workspaceId: binding.workspaceId,
      projectId: binding.projectId,
    };
    await this.tables.setRun(binding.repositoryId, ids, {
      vanishedAt: this.ports.clock.now(),
      ...(changed ? { openIssueCount: count } : {}),
    });
    if (!changed) return;
    let reads = 0;
    for (const link of await this.tables.linksOfRepo(
      binding.workspaceId,
      binding.githubRepoId,
    )) {
      if (reads >= VANISHED_READS) break;
      if (link.tracking !== "TRACKED" || open.has(link.number)) continue;
      const ticket = ticketOf(await this.ports.read(link.ticketId));
      if (
        ticket?.github?.tracking !== "TRACKED" ||
        ticket.github.state !== "OPEN"
      )
        continue;
      reads += 1;
      const response = await client.get<IssueJson>(`${path}/${link.number}`);
      if (response.status === 200)
        await this.applyIssue(context, response.body);
      else await this.vanished(context, ticket, response);
    }
  }

  private async vanished(
    context: RepoContext,
    ticket: TicketView,
    response: GitHubResponse<unknown>,
  ): Promise<void> {
    const { binding, repository, client } = context;
    const at = ISO(this.ports.clock.now());
    const stop = async (reason: string, extra: Action[] = []) => {
      await this.ports.execute(ticket.id, [
        Ticket.actions.stopTracking({ reason: reason as never, at }),
        ...extra,
      ]);
      await this.tables.putLink({
        ...(await this.tables.linkOfTicket(ticket.id))!,
        tracking: "STOPPED",
        stoppedReason: reason,
      });
    };
    if (response.status === 410) return stop("DELETED");
    if (response.status === 404) {
      const repo = await client.get(
        `/repos/${repository.owner}/${repository.name}`,
      );
      if (repo.status === 200) return stop("MISSING");
      throw new GitHubError(
        "REPOSITORY_NOT_FOUND",
        `${repository.owner}/${repository.name} can't be read.`,
      );
    }
    if (response.status !== 301 || !response.location) this.expect(response);
    const location = response.location!;
    const api = new URL(
      `/repos/${repository.owner}/${repository.name}`,
      client.source.host === "github.com"
        ? "https://api.github.com"
        : `https://${client.source.host}`,
    );
    if (!sameHost(location, api.toString()))
      throw new GitHubError(
        "HOST_NOT_ALLOWED",
        "GitHub redirected to another host.",
      );
    const moved = /\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)$/.exec(
      new URL(location).pathname,
    );
    if (!moved)
      throw new GitHubError(
        "GITHUB_UNAVAILABLE",
        "GitHub answered an unknown transfer.",
      );
    const [, owner, name] = moved;
    const target = await client.get<{ id: number }>(`/repos/${owner}/${name}`);
    const issue = await client.get<IssueJson>(
      `/repos/${owner}/${name}/issues/${moved[3]}`,
    );
    if (target.status !== 200 || issue.status !== 200)
      return stop("TRANSFERRED");
    const targetBinding = await this.tables.bindingOfRepo(
      binding.workspaceId,
      target.body.id,
    );
    if (targetBinding?.projectId === binding.projectId) {
      // The target's poll may have imported the moved issue first: the
      // older ticket stays and the newer stops (08 "Creating a ticket").
      const taken = await this.tables.link(
        binding.workspaceId,
        target.body.id,
        issue.body.number,
      );
      if (taken && taken.ticketId !== ticket.id) {
        const other = ticketOf(await this.ports.read(taken.ticketId));
        if (other?.github?.tracking === "TRACKED")
          await this.ports.execute(taken.ticketId, [
            Ticket.actions.stopTracking({ reason: "DUPLICATE_LINK", at }),
          ]);
      }
      await this.ports.execute(ticket.id, [
        Ticket.actions.repointIssue({
          repositoryId: targetBinding.repositoryId,
          githubRepoId: target.body.id,
          owner,
          name,
          number: issue.body.number,
          nodeId: issue.body.node_id,
          url: issue.body.html_url,
          at,
        }),
      ]);
      await this.tables.putLink({
        workspaceId: binding.workspaceId,
        githubRepoId: target.body.id,
        number: issue.body.number,
        ticketId: ticket.id,
        projectId: binding.projectId,
        tracking: "TRACKED",
        stoppedReason: null,
      });
      const targetContext = await this.context(targetBinding);
      if (targetContext && typeof targetContext !== "string")
        await this.applyIssue(targetContext, issue.body);
      return;
    }
    if (targetBinding) return stop("TRANSFERRED");
    return stop("TRANSFERRED", [
      Ticket.actions.addLink({
        id: generateId(),
        kind: "ISSUE",
        key: `${client.source.host}/${owner}/${name}#${issue.body.number}`,
        url: issue.body.html_url,
        title: issue.body.title,
        state: issue.body.state,
        source: "AUTOMATION",
        at,
      }),
    ]);
  }

  /** A 2xx answer, or a typed error the run reports. */
  private expect<T>(response: GitHubResponse<T>): GitHubResponse<T> {
    if (response.status >= 200 && response.status < 300) return response;
    if (response.status === 404)
      throw new GitHubError(
        "REPOSITORY_NOT_FOUND",
        "The repository can't be read with this connection.",
      );
    if (response.status === 410)
      throw new GitHubError(
        "GITHUB_UNAVAILABLE",
        "Issues are disabled on this repository.",
      );
    if (response.status === 403)
      throw new GitHubError("FORBIDDEN", "GitHub refused the request.");
    throw new GitHubError(
      "GITHUB_UNAVAILABLE",
      `GitHub answered ${response.status}.`,
    );
  }
}

export function remoteOf(issue: IssueJson): RemoteIssue {
  return {
    title: issue.title,
    body: issue.body,
    labels: issue.labels,
    assignees: issue.assignees ?? [],
    state: issue.state,
    stateReason: issue.state_reason,
    updatedAt: issue.updated_at,
  };
}

export function mergeTicketOf(ticket: TicketView) {
  const github = ticket.github!;
  return {
    title: ticket.title,
    description: ticket.description,
    descriptionRevisionId: ticket.descriptionRevisionId,
    statusId: ticket.statusId,
    labelIds: ticket.labelIds,
    assignees: ticket.assignees,
    github: {
      base: github.base,
      conflict: conflictOf(github),
      remoteUpdatedAt: github.remoteUpdatedAt,
      state: github.state,
      stateReason: github.stateReason,
    },
  };
}

function labelIdsOf(issue: IssueJson, project: ProjectView): string[] {
  return issue.labels.flatMap((label) => {
    const found = project.labels.find(
      (item) => item.name.toLowerCase() === label.name.toLowerCase(),
    );
    return found ? [found.id] : [];
  });
}

function uniqueLabels(issues: IssueJson[]) {
  const out: { name: string; color?: string | null }[] = [];
  for (const issue of issues)
    for (const label of issue.labels)
      if (
        !out.some(
          (item) => item.name.toLowerCase() === label.name.toLowerCase(),
        )
      )
        out.push(label);
  return out;
}

/** GitHub's timestamp form, which `since` takes. */
export function githubTime(date: Date): string {
  return new Date(Math.floor(date.getTime() / 1000) * 1000)
    .toISOString()
    .replace(".000Z", "Z");
}

/** The key an ETag is stored under: the path and its query, in a fixed order. */
export function urlKey(
  path: string,
  query: Record<string, string | number | undefined>,
): string {
  const search = new URLSearchParams(
    Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, String(value)]),
  );
  return `${path}?${search}`;
}
