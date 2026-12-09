/**
 * github-sync's private tables, as the engine uses them (03 "Switchboard-
 * private tables"). Every write is an upsert or a guarded update, because
 * processors and timers deliver at least once (08 "Idempotency").
 */
import { randomBytes } from "node:crypto";
import type { Kysely } from "kysely";
import type { GithubSyncDB } from "./schema.js";

export type LinkRow = {
  workspaceId: string;
  githubRepoId: number;
  number: number;
  ticketId: string;
  projectId: string;
  tracking: "TRACKED" | "STOPPED";
  stoppedReason: string | null;
};

export type Binding = {
  workspaceId: string;
  githubRepoId: number;
  projectId: string;
  repositoryId: string;
  boundAt: Date;
  /** The mode-switch answer; `PENDING` while the question is open (08 "Sync modes"). */
  modeSwitchKeep: "LOCAL" | "REMOTE" | "PENDING" | null;
  defaultBranch: string | null;
};

export type ImportState = {
  phase: "open" | "closed";
  page: number;
  imported: number;
  total: number | null;
};

export type RunRow = {
  repositoryId: string;
  workspaceId: string;
  projectId: string;
  lastRunAt: Date | null;
  lastSyncedAt: Date | null;
  lastError: string | null;
  errorCount: number;
  reportedError: string | null;
  importState: ImportState | null;
  vanishedAt: Date | null;
  openGitHubIssueCount: number | null;
  commentsCheckedAt: Date | null;
};

const date = (value: Date | string | null) =>
  value == null ? null : new Date(value);

export class SyncTables {
  readonly db: Kysely<GithubSyncDB>;

  constructor(db: Kysely<GithubSyncDB>) {
    this.db = db;
  }

  // ---- GitHub issue links ----

  async link(
    workspaceId: string,
    githubRepoId: number,
    number: number,
  ): Promise<LinkRow | undefined> {
    const row = await this.db
      .selectFrom("github_issue_links")
      .selectAll()
      .where("workspace_id", "=", workspaceId)
      .where("github_repo_id", "=", githubRepoId)
      .where("number", "=", number)
      .executeTakeFirst();
    return row && linkOf(row);
  }

  async linkOfTicket(ticketId: string): Promise<LinkRow | undefined> {
    const row = await this.db
      .selectFrom("github_issue_links")
      .selectAll()
      .where("ticket_id", "=", ticketId)
      .executeTakeFirst();
    return row && linkOf(row);
  }

  async linksOfRepo(
    workspaceId: string,
    githubRepoId: number,
  ): Promise<LinkRow[]> {
    const rows = await this.db
      .selectFrom("github_issue_links")
      .selectAll()
      .where("workspace_id", "=", workspaceId)
      .where("github_repo_id", "=", githubRepoId)
      .execute();
    return rows.map(linkOf);
  }

  /** Writes or moves the row of a ticket: one row per ticket, one ticket per GitHub issue. */
  async putLink(link: LinkRow): Promise<void> {
    await this.db
      .deleteFrom("github_issue_links")
      .where("ticket_id", "=", link.ticketId)
      .where((eb) =>
        eb.or([
          eb("workspace_id", "!=", link.workspaceId),
          eb("github_repo_id", "!=", link.githubRepoId),
          eb("number", "!=", link.number),
        ]),
      )
      .execute();
    const values = {
      workspace_id: link.workspaceId,
      github_repo_id: link.githubRepoId,
      number: link.number,
      ticket_id: link.ticketId,
      project_id: link.projectId,
      tracking: link.tracking,
      stopped_reason: link.stoppedReason,
    };
    await this.db
      .insertInto("github_issue_links")
      .values(values)
      .onConflict((conflict) =>
        conflict
          .columns(["workspace_id", "github_repo_id", "number"])
          .doUpdateSet({
            ticket_id: values.ticket_id,
            project_id: values.project_id,
            tracking: values.tracking,
            stopped_reason: values.stopped_reason,
          }),
      )
      .execute();
  }

  async dropLinkOfTicket(ticketId: string): Promise<void> {
    await this.db
      .deleteFrom("github_issue_links")
      .where("ticket_id", "=", ticketId)
      .execute();
  }

  // ---- Repository bindings ----

  async bindings(): Promise<Binding[]> {
    const rows = await this.db
      .selectFrom("repository_bindings")
      .selectAll()
      .execute();
    return rows.map(bindingOf);
  }

  async binding(repositoryId: string): Promise<Binding | undefined> {
    const row = await this.db
      .selectFrom("repository_bindings")
      .selectAll()
      .where("repository_id", "=", repositoryId)
      .executeTakeFirst();
    return row && bindingOf(row);
  }

  async bindingOfRepo(
    workspaceId: string,
    githubRepoId: number,
  ): Promise<Binding | undefined> {
    const row = await this.db
      .selectFrom("repository_bindings")
      .selectAll()
      .where("workspace_id", "=", workspaceId)
      .where("github_repo_id", "=", githubRepoId)
      .executeTakeFirst();
    return row && bindingOf(row);
  }

  /**
   * Records a binding. The earlier binding of a repository in a workspace
   * wins (08 "Binding"): a second one is refused with the first's row.
   */
  async bind(binding: Omit<Binding, "modeSwitchKeep" | "defaultBranch">) {
    await this.db
      .insertInto("repository_bindings")
      .values({
        workspace_id: binding.workspaceId,
        github_repo_id: binding.githubRepoId,
        project_id: binding.projectId,
        repository_id: binding.repositoryId,
        bound_at: binding.boundAt,
        mode_switch_keep: null,
        default_branch: null,
      })
      .onConflict((conflict) =>
        conflict.columns(["workspace_id", "github_repo_id"]).doNothing(),
      )
      .execute();
    return this.bindingOfRepo(binding.workspaceId, binding.githubRepoId);
  }

  async unbind(repositoryId: string): Promise<void> {
    await this.db
      .deleteFrom("repository_bindings")
      .where("repository_id", "=", repositoryId)
      .execute();
    for (const table of [
      "repository_cursors",
      "request_etags",
      "repository_runs",
      "repository_deliveries",
    ] as const)
      await this.db
        .deleteFrom(table)
        .where("repository_id", "=", repositoryId)
        .execute();
  }

  async setModeSwitch(
    repositoryId: string,
    keep: "LOCAL" | "REMOTE" | "PENDING" | null,
  ) {
    await this.db
      .updateTable("repository_bindings")
      .set({ mode_switch_keep: keep })
      .where("repository_id", "=", repositoryId)
      .execute();
  }

  // ---- Cursors and ETags ----

  async cursor(repositoryId: string) {
    const row = await this.db
      .selectFrom("repository_cursors")
      .selectAll()
      .where("repository_id", "=", repositoryId)
      .executeTakeFirst();
    return {
      issues: date(row?.issues_watermark ?? null),
      comments: date(row?.comments_watermark ?? null),
      nextRunAt: date(row?.next_run_at ?? null),
    };
  }

  async setCursor(
    repositoryId: string,
    patch: Partial<{ issues: Date; comments: Date; nextRunAt: Date | null }>,
  ): Promise<void> {
    const values = {
      ...(patch.issues ? { issues_watermark: patch.issues } : {}),
      ...(patch.comments ? { comments_watermark: patch.comments } : {}),
      ...(patch.nextRunAt !== undefined
        ? { next_run_at: patch.nextRunAt }
        : {}),
    };
    await this.db
      .insertInto("repository_cursors")
      .values({ repository_id: repositoryId, ...values })
      .onConflict((conflict) =>
        conflict.column("repository_id").doUpdateSet(values),
      )
      .execute();
  }

  async etag(repositoryId: string, url: string): Promise<string | null> {
    const row = await this.db
      .selectFrom("request_etags")
      .select("etag")
      .where("repository_id", "=", repositoryId)
      .where("url", "=", url)
      .executeTakeFirst();
    return row?.etag ?? null;
  }

  async setEtag(repositoryId: string, url: string, etag: string | null) {
    if (!etag) return;
    await this.db
      .insertInto("request_etags")
      .values({ repository_id: repositoryId, url, etag })
      .onConflict((conflict) =>
        conflict.columns(["repository_id", "url"]).doUpdateSet({ etag }),
      )
      .execute();
  }

  // ---- seenUpdatedAt ----

  async seen(
    workspaceId: string,
    githubRepoId: number,
    number: number,
  ): Promise<string | null> {
    const row = await this.db
      .selectFrom("github_issue_cursors")
      .select("seen_updated_at")
      .where("workspace_id", "=", workspaceId)
      .where("github_repo_id", "=", githubRepoId)
      .where("number", "=", number)
      .executeTakeFirst();
    return row ? new Date(row.seen_updated_at).toISOString() : null;
  }

  async setSeen(
    workspaceId: string,
    githubRepoId: number,
    number: number,
    at: string,
  ): Promise<void> {
    const seen = new Date(at);
    await this.db
      .insertInto("github_issue_cursors")
      .values({
        workspace_id: workspaceId,
        github_repo_id: githubRepoId,
        number,
        seen_updated_at: seen,
      })
      .onConflict((conflict) =>
        conflict
          .columns(["workspace_id", "github_repo_id", "number"])
          .doUpdateSet({ seen_updated_at: seen }),
      )
      .execute();
  }

  // ---- Comment map ----

  async commentOf(
    workspaceId: string,
    githubRepoId: number,
    githubCommentId: number,
  ) {
    return this.db
      .selectFrom("comment_map")
      .select(["ticket_id", "comment_id"])
      .where("workspace_id", "=", workspaceId)
      .where("github_repo_id", "=", githubRepoId)
      .where("github_comment_id", "=", githubCommentId)
      .executeTakeFirst();
  }

  async putComment(row: {
    workspaceId: string;
    githubRepoId: number;
    githubCommentId: number;
    ticketId: string;
    commentId: string;
  }): Promise<void> {
    await this.db
      .insertInto("comment_map")
      .values({
        workspace_id: row.workspaceId,
        github_repo_id: row.githubRepoId,
        github_comment_id: row.githubCommentId,
        ticket_id: row.ticketId,
        comment_id: row.commentId,
      })
      .onConflict((conflict) =>
        conflict
          .columns(["workspace_id", "github_repo_id", "github_comment_id"])
          .doUpdateSet({ ticket_id: row.ticketId, comment_id: row.commentId }),
      )
      .execute();
  }

  // ---- Attachment stand-ins ----

  /**
   * The opaque id of an attachment fragment of one document: the row's id
   * when it exists, else a new random 128-bit id (08 "Body rendering").
   */
  async attachmentId(input: {
    workspaceId: string;
    documentId: string;
    attachmentRef: string;
    markdown: string;
  }): Promise<string> {
    const known = await this.db
      .selectFrom("attachment_links")
      .select("id")
      .where("workspace_id", "=", input.workspaceId)
      .where("document_id", "=", input.documentId)
      .where("markdown", "=", input.markdown)
      .executeTakeFirst();
    if (known) return known.id;
    const id = randomBytes(16).toString("base64url");
    await this.db
      .insertInto("attachment_links")
      .values({
        id,
        workspace_id: input.workspaceId,
        document_id: input.documentId,
        attachment_ref: input.attachmentRef,
        markdown: input.markdown,
      })
      .execute();
    return id;
  }

  // ---- Webhook deliveries ----

  async lastDelivery(repositoryId: string): Promise<Date | null> {
    const row = await this.db
      .selectFrom("repository_deliveries")
      .select("last_delivery_at")
      .where("repository_id", "=", repositoryId)
      .executeTakeFirst();
    return date(row?.last_delivery_at ?? null);
  }

  async setDelivery(repositoryId: string, at: Date): Promise<void> {
    await this.db
      .insertInto("repository_deliveries")
      .values({ repository_id: repositoryId, last_delivery_at: at })
      .onConflict((conflict) =>
        conflict.column("repository_id").doUpdateSet({ last_delivery_at: at }),
      )
      .execute();
  }

  // ---- Runs ----

  async run(repositoryId: string): Promise<RunRow | undefined> {
    const row = await this.db
      .selectFrom("repository_runs")
      .selectAll()
      .where("repository_id", "=", repositoryId)
      .executeTakeFirst();
    if (!row) return undefined;
    return {
      repositoryId: row.repository_id,
      workspaceId: row.workspace_id,
      projectId: row.project_id,
      lastRunAt: date(row.last_run_at),
      lastSyncedAt: date(row.last_synced_at),
      lastError: row.last_error,
      errorCount: Number(row.error_count),
      reportedError: row.reported_error,
      importState: row.import_state
        ? (JSON.parse(row.import_state) as ImportState)
        : null,
      vanishedAt: date(row.vanished_at),
      openGitHubIssueCount: row.open_issue_count,
      commentsCheckedAt: date(row.comments_checked_at),
    };
  }

  async setRun(
    repositoryId: string,
    ids: { workspaceId: string; projectId: string },
    patch: Partial<Omit<RunRow, "repositoryId" | "workspaceId" | "projectId">>,
  ): Promise<void> {
    const values = {
      ...("lastRunAt" in patch ? { last_run_at: patch.lastRunAt } : {}),
      ...("lastSyncedAt" in patch
        ? { last_synced_at: patch.lastSyncedAt }
        : {}),
      ...("lastError" in patch ? { last_error: patch.lastError } : {}),
      ...("errorCount" in patch ? { error_count: patch.errorCount } : {}),
      ...("reportedError" in patch
        ? { reported_error: patch.reportedError }
        : {}),
      ...("importState" in patch
        ? {
            import_state: patch.importState
              ? JSON.stringify(patch.importState)
              : null,
          }
        : {}),
      ...("vanishedAt" in patch ? { vanished_at: patch.vanishedAt } : {}),
      ...("openGitHubIssueCount" in patch
        ? { open_issue_count: patch.openGitHubIssueCount }
        : {}),
      ...("commentsCheckedAt" in patch
        ? { comments_checked_at: patch.commentsCheckedAt }
        : {}),
    };
    await this.db
      .insertInto("repository_runs")
      .values({
        repository_id: repositoryId,
        workspace_id: ids.workspaceId,
        project_id: ids.projectId,
        error_count: 0,
        ...values,
      })
      .onConflict((conflict) =>
        conflict.column("repository_id").doUpdateSet(values),
      )
      .execute();
  }
}

function linkOf(row: GithubSyncDB["github_issue_links"]): LinkRow {
  return {
    workspaceId: row.workspace_id,
    githubRepoId: Number(row.github_repo_id),
    number: Number(row.number),
    ticketId: row.ticket_id,
    projectId: row.project_id,
    tracking: row.tracking as LinkRow["tracking"],
    stoppedReason: row.stopped_reason,
  };
}

function bindingOf(row: GithubSyncDB["repository_bindings"]): Binding {
  return {
    workspaceId: row.workspace_id,
    githubRepoId: Number(row.github_repo_id),
    projectId: row.project_id,
    repositoryId: row.repository_id,
    boundAt: new Date(row.bound_at),
    modeSwitchKeep: row.mode_switch_keep as Binding["modeSwitchKeep"],
    defaultBranch: row.default_branch,
  };
}
