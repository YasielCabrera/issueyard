/**
 * Outbound sync (08 "Push queue", "Comments outbound", "Publishing native
 * tickets"). One `push_queue` row per ticket's fields, per comment and per
 * publish request. Pushes are computed from state against `SyncBase`, never
 * replayed from operations, so a repeated or late row sends nothing twice.
 */
import { Ticket } from "../../document-models/ticket/index.js";
import {
  commentBodyHash,
  commentMarker,
  commentMarkerOf,
  descriptionHash,
  publishMarker,
  publishMarkerOf,
  remoteBodyHash,
  render,
  type RenderContext,
} from "./body.js";
import {
  RateLimited,
  Unauthorized,
  type GitHubClient,
  type GitHubResponse,
} from "./client.js";
import {
  COMMENT_DELAY_MS,
  COMMENT_EDIT_MS,
  LABEL_CACHE_MS,
  PUBLISH_MAX_WAIT_MS,
  PUBLISH_QUIET_MS,
  PUSH_CLOSE_MS,
  PUSH_DEBOUNCE_MS,
  PUSH_MAX_WAIT_MS,
  PUSH_RETRY_HOURLY_FOR_MS,
  PUSH_RETRY_MS,
  connectUrl,
} from "./config.js";
import {
  urlKey,
  type CommentJson,
  type Engine,
  type EnginePorts,
  type GitHubIssueJson,
  type RepoContext,
} from "./engine.js";
import { GitHubError } from "./errors.js";
import { logGitHub } from "./log.js";
import {
  githubIssueStateOf,
  loginOfAssignee,
  stateOfStatus,
  type GitHubIssueState,
  type SyncBase,
} from "./merge.js";
import type { SyncTables } from "./tables.js";
import {
  conflictOf,
  membersOf,
  projectOf,
  ticketOf,
  type ProjectView,
  type TicketComment,
  type TicketView,
  type WorkspaceView,
} from "./views.js";

/** The `comment_id` of a ticket's publish row. */
export const PUBLISH_ROW = "#publish";
/** A row that waits for a person: a local change or **Retry** wakes it. */
const PARKED = new Date("9999-12-31T00:00:00.000Z");
const ASSIGNEE_MAX = 10;
const HOUR_MS = 60 * 60_000;

export type SyncedField =
  | "title"
  | "description"
  | "labels"
  | "assignees"
  | "state";

export type Rejected = {
  field: "labels" | "assignees";
  value: string;
  message: string;
};

/**
 * Why a field is held (08 "Agents and GitHub"): an agent that may not post
 * changed it, or automation closed the ticket after an agent's change.
 */
export type HoldReason = "AGENT" | "AGENT_AUTOMATION";

export type QueueRow = {
  ticketId: string;
  commentId: string;
  dueAt: Date;
  queuedAt: Date;
  heldFields: SyncedField[];
  holdReason: HoldReason | null;
  rejected: Rejected[];
  error: string | null;
  attemptAt: Date | null;
  attempts: number;
};

/** What one `PATCH` sends, and the `SyncBase` fields it would set. */
type Outgoing = {
  title?: string;
  description?: string;
  labels?: string[];
  assignees?: string[];
  state?: { state: "open" | "closed"; state_reason: string };
};

const lower = (value: string) => value.toLowerCase();
const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.some((y) => lower(x) === lower(y)));

/** 08 "Status to GitHub state": the request a status stands for. */
export function stateRequest(
  statusId: string,
  statuses: ProjectView["statuses"],
): { state: "open" | "closed"; state_reason: string } {
  const status = statuses.find((item) => item.id === statusId);
  if (status?.category === "COMPLETED")
    return { state: "closed", state_reason: "completed" };
  if (status?.category === "CANCELED")
    return {
      state: "closed",
      state_reason:
        status.closeReason === "DUPLICATE" ? "duplicate" : "not_planned",
    };
  return { state: "open", state_reason: "reopened" };
}

export class PushQueue {
  private running: Promise<void> | undefined;
  /** The last edit per ticket, for the publish worker's 30 s of quiet. */
  private readonly lastEdit = new Map<string, number>();
  private readonly labelCache = new Map<
    string,
    { at: number; names: string[] }
  >();

  private readonly tables: SyncTables;
  private readonly engine: Engine;
  private readonly ports: EnginePorts;

  constructor(tables: SyncTables, engine: Engine, ports: EnginePorts) {
    this.tables = tables;
    this.engine = engine;
    this.ports = ports;
  }

  private get db() {
    return this.tables.db;
  }

  private now(): Date {
    return this.ports.clock.now();
  }

  // ---- Queueing ----

  /**
   * Queues a ticket's fields: due `delayMs` after now, never later than
   * 60 s after the row was first queued. A row that was waiting for a
   * person (an error, a rejected value) starts again.
   */
  async enqueue(
    ticketId: string,
    options: {
      delayMs?: number;
      hold?: SyncedField[];
      holdReason?: HoldReason;
      release?: SyncedField[];
    } = {},
  ): Promise<void> {
    const now = this.now();
    const row = await this.row(ticketId, "");
    const delay = options.delayMs ?? PUSH_DEBOUNCE_MS;
    const fresh = !row || row.dueAt.getTime() === PARKED.getTime();
    const queuedAt = fresh ? now : row.queuedAt;
    const due = new Date(
      Math.min(
        now.getTime() + delay,
        queuedAt.getTime() + PUSH_MAX_WAIT_MS,
        fresh ? Infinity : row.dueAt.getTime(),
      ),
    );
    const released = new Set(options.release ?? []);
    const held = [
      ...(row?.heldFields ?? []).filter((field) => !released.has(field)),
      ...(options.hold ?? []).filter(
        (field) => !row?.heldFields.includes(field),
      ),
    ];
    const rejected = (row?.rejected ?? []).filter(
      (item) => !released.has(item.field),
    );
    await this.put({
      ticketId,
      commentId: "",
      dueAt: options.hold?.length && !released.size && row ? row.dueAt : due,
      queuedAt,
      heldFields: held,
      holdReason: !held.length
        ? null
        : options.hold?.length
          ? (options.holdReason ?? "AGENT")
          : (row?.holdReason ?? "AGENT"),
      rejected,
      error: null,
      attemptAt: null,
      attempts: 0,
    });
  }

  /** A comment operation: due 2 s later; edits within 10 s coalesce. */
  async enqueueComment(
    ticketId: string,
    commentId: string,
    kind: "create" | "edit" | "delete",
  ): Promise<void> {
    const now = this.now();
    const row = await this.row(ticketId, commentId);
    const delay = kind === "edit" ? COMMENT_EDIT_MS : COMMENT_DELAY_MS;
    await this.put({
      ticketId,
      commentId,
      dueAt: new Date(now.getTime() + delay),
      queuedAt: row?.queuedAt ?? now,
      heldFields: [],
      holdReason: null,
      rejected: [],
      error: null,
      attemptAt: row?.attemptAt ?? null,
      attempts: 0,
    });
  }

  /** `REQUEST_PUBLISH`: due after 30 s without edits, at most 2 min after the request. */
  async enqueuePublish(ticketId: string, requestedAt: Date): Promise<void> {
    const row = await this.row(ticketId, PUBLISH_ROW);
    await this.put({
      ticketId,
      commentId: PUBLISH_ROW,
      dueAt: this.publishDue(ticketId, requestedAt),
      queuedAt: requestedAt,
      heldFields: [],
      holdReason: null,
      rejected: [],
      error: null,
      attemptAt: row?.attemptAt ?? null,
      attempts: 0,
    });
  }

  private publishDue(ticketId: string, requestedAt: Date): Date {
    const edit = this.lastEdit.get(ticketId);
    const quiet =
      edit == null || this.now().getTime() - edit >= PUBLISH_QUIET_MS
        ? this.now().getTime()
        : edit + PUBLISH_QUIET_MS;
    return new Date(
      Math.min(quiet, requestedAt.getTime() + PUBLISH_MAX_WAIT_MS),
    );
  }

  /** A person edited the ticket: a waiting publish waits 30 s more. */
  async noteEdit(ticketId: string): Promise<void> {
    this.lastEdit.set(ticketId, this.now().getTime());
    const row = await this.row(ticketId, PUBLISH_ROW);
    if (!row || row.error) return;
    await this.db
      .updateTable("push_queue")
      .set({ due_at: this.publishDue(ticketId, row.queuedAt) })
      .where("ticket_id", "=", ticketId)
      .where("comment_id", "=", PUBLISH_ROW)
      .execute();
  }

  /** Stop tracking drops pending pushes; `CANCEL_PUBLISH` drops the publish. */
  async drop(ticketId: string, commentId?: string): Promise<void> {
    let query = this.db
      .deleteFrom("push_queue")
      .where("ticket_id", "=", ticketId);
    if (commentId !== undefined)
      query = query.where("comment_id", "=", commentId);
    await query.execute();
  }

  /**
   * **Retry** and **Send to GitHub**: clears the error, the rejected
   * values and the holds of the ticket or of one comment, and queues it.
   */
  async retry(ticketId: string, commentId?: string): Promise<void> {
    const now = this.now();
    let query = this.db
      .updateTable("push_queue")
      .set({
        error: null,
        rejected: "[]",
        held_fields: "[]",
        hold_reason: null,
        due_at: now,
        attempts: 0,
      })
      .where("ticket_id", "=", ticketId);
    if (commentId) query = query.where("comment_id", "=", commentId);
    await query.execute();
    if (!commentId && !(await this.row(ticketId, "")))
      await this.enqueue(ticketId, { delayMs: 0 });
  }

  /** Wakes the rows of these tickets that wait on an error, for a changed connection. */
  async wake(ticketIds: string[]): Promise<void> {
    if (!ticketIds.length) return;
    await this.db
      .updateTable("push_queue")
      .set({ due_at: new Date(this.now().getTime() + PUSH_DEBOUNCE_MS) })
      .where("ticket_id", "in", ticketIds)
      .where("error", "is not", null)
      .execute();
  }

  async rows(ticketId: string): Promise<QueueRow[]> {
    const rows = await this.db
      .selectFrom("push_queue")
      .selectAll()
      .where("ticket_id", "=", ticketId)
      .execute();
    return rows.map(rowOf);
  }

  private async row(
    ticketId: string,
    commentId: string,
  ): Promise<QueueRow | undefined> {
    const row = await this.db
      .selectFrom("push_queue")
      .selectAll()
      .where("ticket_id", "=", ticketId)
      .where("comment_id", "=", commentId)
      .executeTakeFirst();
    return row && rowOf(row);
  }

  private async put(row: QueueRow): Promise<void> {
    const values = {
      due_at: row.dueAt,
      queued_at: row.queuedAt,
      held_fields: JSON.stringify(row.heldFields),
      hold_reason: row.holdReason,
      rejected: JSON.stringify(row.rejected),
      error: row.error,
      attempt_at: row.attemptAt,
      attempts: row.attempts,
    };
    await this.db
      .insertInto("push_queue")
      .values({ ticket_id: row.ticketId, comment_id: row.commentId, ...values })
      .onConflict((conflict) =>
        conflict.columns(["ticket_id", "comment_id"]).doUpdateSet(values),
      )
      .execute();
  }

  private async update(
    row: QueueRow,
    patch: Partial<Omit<QueueRow, "ticketId" | "commentId">>,
  ): Promise<void> {
    await this.put({ ...row, ...patch });
  }

  private async remove(row: QueueRow): Promise<void> {
    await this.drop(row.ticketId, row.commentId);
  }

  // ---- The worker ----

  /** Works every due row, one at a time; a second call joins the running one. */
  runDue(): Promise<void> {
    this.running ??= this.drain().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async drain(): Promise<void> {
    const rows = (
      await this.db
        .selectFrom("push_queue")
        .selectAll()
        .where("due_at", "<=", this.now())
        .orderBy("due_at")
        .execute()
    ).map(rowOf);
    // A ticket's publish goes before its fields and comments.
    rows.sort(
      (a, b) =>
        Number(b.commentId === PUBLISH_ROW) -
          Number(a.commentId === PUBLISH_ROW) ||
        a.dueAt.getTime() - b.dueAt.getTime(),
    );
    for (const row of rows) {
      const current = await this.row(row.ticketId, row.commentId);
      if (!current || current.dueAt > this.now()) continue;
      try {
        if (row.commentId === PUBLISH_ROW) await this.publish(current);
        else if (row.commentId === "") await this.pushTicket(current);
        else await this.pushComment(current);
      } catch (error) {
        await this.failed(current, error);
      }
    }
  }

  /** The repository context of a tracked ticket, or why it can't push now. */
  private async contextOf(
    ticket: TicketView,
    repositoryId: string,
  ): Promise<RepoContext | "drop" | "wait" | "park"> {
    const binding = await this.tables.binding(repositoryId);
    if (!binding) return "drop";
    const context = await this.engine.context(binding);
    if (context === null) return "drop";
    if (typeof context === "string") return "wait";
    if (context.repository.syncMode !== "TWO_WAY") return "drop";
    if (binding.modeSwitchKeep === "PENDING") return "park";
    if (ticket.projectId !== binding.projectId) return "drop";
    return context;
  }

  /** Keeps a row for later without counting a failure: "Needs a connection" or a mode-switch question. */
  private async hold(row: QueueRow, how: "wait" | "park"): Promise<void> {
    await this.update(row, {
      dueAt:
        how === "park"
          ? PARKED
          : new Date(this.now().getTime() + PUSH_RETRY_MS[0]),
    });
  }

  // ---- Fields ----

  private async pushTicket(row: QueueRow): Promise<void> {
    let ticket = ticketOf(await this.ports.read(row.ticketId));
    if (!ticket?.github || ticket.github.tracking !== "TRACKED")
      return this.remove(row);
    const context = await this.contextOf(ticket, ticket.github.repositoryId);
    if (context === "drop") return this.remove(row);
    if (context === "wait" || context === "park")
      return this.hold(row, context);
    let outgoing = await this.outgoing(context, ticket, row);
    if (!Object.keys(outgoing).length) return this.settled(row);

    const { repository, client, binding } = context;
    const path = `/repos/${repository.owner}/${repository.name}/issues/${ticket.github.number}`;
    const etagKey = urlKey(path, {});
    const before = await client.get<GitHubIssueJson>(path, undefined, {
      etag: await this.tables.etag(binding.repositoryId, etagKey),
      budget: "interactive",
    });
    if (!before.notModified) {
      const githubIssue = this.expect(before, context).body;
      await this.tables.setEtag(binding.repositoryId, etagKey, before.etag);
      await this.engine.applyGitHubIssue(context, githubIssue);
      ticket = ticketOf(await this.ports.read(row.ticketId));
      if (!ticket?.github || ticket.github.tracking !== "TRACKED")
        return this.remove(row);
      outgoing = await this.outgoing(context, ticket, row);
      if (!Object.keys(outgoing).length) return this.settled(row);
    }

    const rejected: Rejected[] = [];
    if (outgoing.labels) {
      const refused = await this.ensureLabels(context, outgoing.labels);
      for (const name of refused)
        rejected.push({
          field: "labels",
          value: name,
          message: `Can't create label '${name}' on ${repository.owner}/${repository.name}`,
        });
      outgoing.labels = outgoing.labels.filter(
        (name) => !refused.includes(name),
      );
    }

    let error: string | null = null;
    const rendered =
      outgoing.description === undefined
        ? undefined
        : await render(
            outgoing.description,
            await this.renderContext(
              context.workspace,
              ticket.id,
              outgoing.description,
            ),
          );
    let response = await client.patch<GitHubIssueJson>(
      path,
      patchBody(outgoing, rendered),
    );
    if (response.status === 422 && rendered !== undefined) {
      // Title and the other fields still push (08 "Failure modes").
      error = "GitHub rejected the description: too long";
      delete outgoing.description;
      if (!Object.keys(outgoing).length) return this.park(row, error);
      response = await client.patch<GitHubIssueJson>(path, patchBody(outgoing));
    }
    const githubIssue = this.expect(response, context).body;

    const sentLabels = outgoing.labels ?? [];
    for (const name of sentLabels)
      if (
        !githubIssue.labels.some((label) => lower(label.name) === lower(name))
      )
        rejected.push({
          field: "labels",
          value: name,
          message: `GitHub didn't accept: label ${name}`,
        });
    for (const login of outgoing.assignees ?? [])
      if (
        !(githubIssue.assignees ?? []).some(
          (a) => lower(a.login) === lower(login),
        )
      )
        rejected.push({
          field: "assignees",
          value: login,
          message: `GitHub didn't accept: assignee @${login}`,
        });

    const workspace = context.workspace;
    const pushed: Partial<SyncBase> = {};
    if (outgoing.title !== undefined) pushed.title = githubIssue.title;
    if (outgoing.description !== undefined)
      pushed.bodyHash = remoteBodyHash(
        githubIssue.body,
        await this.engine.bodyContext(workspace, githubIssue.body),
      );
    if (outgoing.labels !== undefined)
      pushed.labels = githubIssue.labels.map((label) => label.name);
    if (outgoing.assignees !== undefined)
      pushed.assignees = (githubIssue.assignees ?? []).map((a) => a.login);
    if (outgoing.state !== undefined)
      pushed.state = githubIssueStateOf(githubIssue);

    const clean = await this.engine.mergeResponse(
      context,
      row.ticketId,
      githubIssue,
      pushed,
    );
    const current = ticketOf(await this.ports.read(row.ticketId));
    if (!current?.github) return this.remove(row);
    await this.ports.execute(row.ticketId, [
      Ticket.actions.markPushed({
        remoteUpdatedAt: clean
          ? githubIssue.updated_at
          : current.github.remoteUpdatedAt,
        base: pushed,
        at: this.now().toISOString(),
      }),
    ]);
    await this.settled(
      { ...row, rejected: [...row.rejected, ...rejected] },
      error,
    );
  }

  /**
   * After a push: a row with nothing to wait for goes; one with rejected
   * values, holds or an error stays, parked, for the ticket's push state.
   */
  private async settled(
    row: QueueRow,
    error: string | null = null,
  ): Promise<void> {
    const latest = await this.row(row.ticketId, row.commentId);
    if (latest && latest.dueAt.getTime() !== row.dueAt.getTime()) {
      // Changed again while this push ran: keep its new due time.
      await this.update(latest, {
        rejected: row.rejected,
        error: error ?? latest.error,
      });
      return;
    }
    if (!row.rejected.length && !row.heldFields.length && !error)
      return this.remove(row);
    await this.update(row, { dueAt: PARKED, error, attempts: 0 });
  }

  private async park(row: QueueRow, error: string): Promise<void> {
    await this.update(row, { dueAt: PARKED, error, attempts: 0 });
  }

  /**
   * The fields where local differs from `base`, minus conflicted and held
   * fields, rejected values and local-only assignees (08 "Three-way merge").
   */
  async outgoing(
    context: RepoContext,
    ticket: TicketView,
    row: Pick<QueueRow, "heldFields" | "rejected"> = {
      heldFields: [],
      rejected: [],
    },
  ): Promise<Outgoing> {
    const github = ticket.github!;
    const base = github.base;
    const project = projectOf(await this.ports.read(ticket.projectId))!;
    const conflicted = new Set(conflictOf(github)?.fields ?? []);
    const held = new Set<string>(row.heldFields);
    if (await this.statusHeld(ticket)) held.add("state");
    const skip = (field: SyncedField) =>
      conflicted.has(field) || held.has(field);
    const out: Outgoing = {};
    if (!skip("title") && ticket.title !== base.title) out.title = ticket.title;
    if (!skip("description")) {
      const body = await this.engine.bodyContext(context.workspace);
      if (descriptionHash(ticket.description, body) !== base.bodyHash)
        out.description = ticket.description;
    }
    const rejectedOf = (field: Rejected["field"]) =>
      row.rejected.filter((r) => r.field === field).map((r) => lower(r.value));
    if (!skip("labels")) {
      const refused = rejectedOf("labels");
      const names = ticket.labelIds
        .flatMap((id) => project.labels.find((l) => l.id === id)?.name ?? [])
        .filter((name) => !refused.includes(lower(name)));
      if (
        !sameSet(
          names,
          base.labels.filter((n) => !refused.includes(lower(n))),
        )
      )
        out.labels = names;
    }
    if (!skip("assignees")) {
      const refused = rejectedOf("assignees");
      const members = membersOf(context.workspace);
      const logins: string[] = [];
      for (const assignee of ticket.assignees) {
        const login = loginOfAssignee(assignee, members);
        if (
          login &&
          !refused.includes(lower(login)) &&
          !logins.some((l) => lower(l) === lower(login))
        )
          logins.push(login);
      }
      const capped = logins.slice(0, ASSIGNEE_MAX);
      if (
        !sameSet(
          capped,
          base.assignees.filter((n) => !refused.includes(lower(n))),
        )
      )
        out.assignees = capped;
    }
    if (!skip("state")) {
      const local: GitHubIssueState = stateOfStatus(
        ticket.statusId,
        project.statuses,
      );
      if (local !== base.state)
        out.state = stateRequest(ticket.statusId, project.statuses);
    }
    return out;
  }

  /** P16: a status whose category changed across the line holds the state of its tickets. */
  private async statusHeld(ticket: TicketView): Promise<boolean> {
    const hold = await this.db
      .selectFrom("repository_status_holds")
      .select("ticket_ids")
      .where("project_id", "=", ticket.projectId)
      .where("status_id", "=", ticket.statusId)
      .executeTakeFirst();
    return (
      !!hold && (JSON.parse(hold.ticket_ids) as string[]).includes(ticket.id)
    );
  }

  /**
   * Creates the labels GitHub lacks before a push sends them (08 "Labels").
   * A 422 means it exists: the cache refreshes. A 403 drops the label from
   * the push; the names returned are the dropped ones.
   */
  private async ensureLabels(
    context: RepoContext,
    names: string[],
  ): Promise<string[]> {
    const { repository, client, binding } = context;
    const path = `/repos/${repository.owner}/${repository.name}/labels`;
    let known = await this.repoLabels(context);
    const project = projectOf(await this.ports.read(binding.projectId))!;
    const refused: string[] = [];
    for (const name of names) {
      if (known.some((item) => lower(item) === lower(name))) continue;
      const label = project.labels.find((l) => lower(l.name) === lower(name));
      const response = await client.post<{ name: string }>(path, {
        name,
        color: (label?.color ?? "#ededed").replace(/^#/, ""),
        ...(label?.description
          ? { description: label.description.slice(0, 100) }
          : {}),
      });
      if (response.status === 201) {
        known = [...known, name];
        this.labelCache.set(binding.repositoryId, {
          at: this.ports.clock.nowMs(),
          names: known,
        });
      } else if (response.status === 422) {
        known = await this.repoLabels(context, true);
      } else if (response.status === 403) {
        refused.push(name);
      } else this.expect(response, context);
    }
    return refused;
  }

  /** The repository's label names, cached 10 min and refreshed with a conditional request. */
  private async repoLabels(
    context: RepoContext,
    force = false,
  ): Promise<string[]> {
    const { repository, client, binding } = context;
    const cached = this.labelCache.get(binding.repositoryId);
    const now = this.ports.clock.nowMs();
    if (cached && !force && now - cached.at < LABEL_CACHE_MS)
      return cached.names;
    const path = `/repos/${repository.owner}/${repository.name}/labels`;
    const names: string[] = [];
    for (let page = 1; page <= 10; page++) {
      const query = { per_page: 100, page };
      const url = urlKey(path, query);
      const response = await client.get<{ name: string }[]>(path, query, {
        etag:
          cached && !force
            ? await this.tables.etag(binding.repositoryId, url)
            : null,
        budget: "interactive",
      });
      if (response.notModified && cached) {
        this.labelCache.set(binding.repositoryId, { ...cached, at: now });
        return cached.names;
      }
      for (const label of this.expect(response, context).body)
        names.push(label.name);
      await this.tables.setEtag(binding.repositoryId, url, response.etag);
      if (!response.nextPage) break;
    }
    this.labelCache.set(binding.repositoryId, { at: now, names });
    return names;
  }

  // ---- Comments ----

  private async pushComment(row: QueueRow): Promise<void> {
    const ticket = ticketOf(await this.ports.read(row.ticketId));
    const comment = ticket?.comments.find((item) => item.id === row.commentId);
    if (!ticket?.github || ticket.github.tracking !== "TRACKED" || !comment)
      return this.remove(row);
    if (comment.internal) return this.remove(row);
    if (await this.row(row.ticketId, PUBLISH_ROW)) return;
    const context = await this.contextOf(ticket, ticket.github.repositoryId);
    if (context === "drop") return this.remove(row);
    if (context === "wait" || context === "park")
      return this.hold(row, context);
    const { repository } = context;
    const base = `/repos/${repository.owner}/${repository.name}/issues`;

    if (comment.github) {
      const poster = await this.posterOf(context, comment);
      const client = poster?.client ?? context.client;
      if (comment.deletedAt) {
        const response = await client.delete(
          `${base}/comments/${comment.github.commentId}`,
        );
        if (response.status !== 404 && response.status !== 410)
          this.expect(response, context, "comment");
        return this.remove(row);
      }
      const body = await this.decorated(context, ticket, comment, poster);
      if (commentBodyHash(body) === comment.github.syncedBodyHash)
        return this.remove(row);
      const response = await client.patch<CommentJson>(
        `${base}/comments/${comment.github.commentId}`,
        { body },
      );
      const remote = this.expect(response, context, "comment").body;
      await this.linkComment(context, ticket, comment, remote);
      return this.remove(row);
    }

    if (comment.deletedAt) return this.remove(row);
    const poster = await this.posterOf(context, comment);
    if (!poster) return this.park(row, "NOT_CONNECTED");
    if (row.attemptAt) {
      const found = await this.findPosted(context, ticket, comment, row);
      if (found) {
        await this.linkComment(context, ticket, comment, found);
        return this.remove(row);
      }
    }
    const body = await this.decorated(context, ticket, comment, poster);
    await this.update(row, { attemptAt: this.now() });
    const response = await poster.client.post<CommentJson>(
      `${base}/${ticket.github.number}/comments`,
      { body },
    );
    const remote = this.expect(response, context, "comment").body;
    await this.linkComment(context, ticket, comment, remote);
    await this.remove(row);
  }

  /**
   * Who posts a comment (08 "Comments outbound"): the author's own
   * connection on this host, else the app for an `APP_INSTALLATION`
   * repository connection, else nobody. Agents' comments are the Agents
   * lane's to route; until it does, an agent's comment isn't posted.
   */
  private async posterOf(
    context: RepoContext,
    comment: TicketComment,
  ): Promise<{ client: GitHubClient; asApp: boolean } | null> {
    if (comment.author.label) return null;
    const address = comment.author.address?.toLowerCase();
    const own = context.workspace.githubConnections.find(
      (connection) =>
        connection.ownerAddress.toLowerCase() === address &&
        connection.host === context.repository.host,
    );
    if (own) {
      try {
        return {
          client: await this.ports.sources.client(own.secretRef),
          asApp: false,
        };
      } catch (error) {
        if (!(error instanceof Unauthorized)) throw error;
      }
    }
    const repoConnection = context.workspace.githubConnections.find(
      (connection) => connection.id === context.repository.connectionId,
    );
    if (repoConnection?.kind === "APP_INSTALLATION")
      return { client: context.client, asApp: true };
    return null;
  }

  /**
   * The decorated body: the attribution line when the app posts for a
   * member, the reply quote, `render(body)`, then the marker.
   */
  private async decorated(
    context: RepoContext,
    ticket: TicketView,
    comment: TicketComment,
    poster: { asApp: boolean } | null,
  ): Promise<string> {
    const workspace = context.workspace;
    const member = workspace.members.find(
      (m) => m.address.toLowerCase() === comment.author.address?.toLowerCase(),
    );
    const parts: string[] = [];
    if (poster?.asApp)
      parts.push(
        `**${member?.displayName ?? member?.handle ?? "Someone"}** wrote:`,
      );
    if (comment.parentId) {
      const parent = ticket.comments.find((c) => c.id === comment.parentId);
      if (parent) {
        const parentMember = workspace.members.find(
          (m) =>
            m.address.toLowerCase() === parent.author.address?.toLowerCase(),
        );
        const who =
          parent.github?.authorLogin ??
          parent.author.githubLogin ??
          parentMember?.githubLogin ??
          parentMember?.handle ??
          "someone";
        const first = parent.body.split("\n")[0] ?? "";
        parts.push(`> Replying to @${who}: ${first}`);
      }
    }
    parts.push(
      await render(
        comment.body,
        await this.renderContext(workspace, ticket.id, comment.body),
      ),
    );
    return `${parts.join("\n\n")}\n\n${commentMarker(workspace.id, comment.id)}`;
  }

  /** A comment whose `POST` may have landed: looks for its marker since the attempt. */
  private async findPosted(
    context: RepoContext,
    ticket: TicketView,
    comment: TicketComment,
    row: QueueRow,
  ): Promise<CommentJson | null> {
    const { repository, client } = context;
    const since = new Date(row.attemptAt!.getTime() - 60_000);
    const path = `/repos/${repository.owner}/${repository.name}/issues/${ticket.github!.number}/comments`;
    for (let page = 1; page <= 10; page++) {
      const response = await client.get<CommentJson[]>(
        path,
        { since: since.toISOString(), per_page: 100, page },
        { budget: "interactive" },
      );
      for (const item of this.expect(response, context).body) {
        const marker = commentMarkerOf(item.body ?? "");
        if (
          marker?.workspaceId === context.workspace.id &&
          marker.commentId === comment.id
        )
          return item;
      }
      if (!response.nextPage) break;
    }
    return null;
  }

  private async linkComment(
    context: RepoContext,
    ticket: TicketView,
    comment: TicketComment,
    remote: CommentJson,
  ): Promise<void> {
    await this.ports.execute(ticket.id, [
      Ticket.actions.markPushed({
        remoteUpdatedAt: ticket.github!.remoteUpdatedAt,
        comment: {
          id: comment.id,
          github: {
            commentId: remote.id,
            url: remote.html_url,
            authorLogin: remote.user?.login ?? "ghost",
            syncedBodyHash: commentBodyHash(remote.body ?? ""),
          },
        },
        at: this.now().toISOString(),
      }),
    ]);
    await this.tables.putComment({
      workspaceId: context.binding.workspaceId,
      githubRepoId: context.binding.githubRepoId,
      githubCommentId: remote.id,
      ticketId: ticket.id,
      commentId: comment.id,
    });
  }

  // ---- Publishing ----

  private async publish(row: QueueRow): Promise<void> {
    const ticket = ticketOf(await this.ports.read(row.ticketId));
    if (!ticket || ticket.github || !ticket.publishRequest)
      return this.remove(row);
    const repositoryId = ticket.publishRequest.repositoryId;
    const binding = await this.tables.binding(repositoryId);
    if (!binding) return this.park(row, "The repository isn't bound any more.");
    const context = await this.engine.context(binding);
    if (context === null) return this.remove(row);
    if (typeof context === "string") return this.hold(row, "wait");
    const { repository, client, workspace } = context;
    if (repository.syncMode !== "TWO_WAY")
      return this.park(
        row,
        `${repository.owner}/${repository.name} doesn't sync both ways.`,
      );
    const project = projectOf(await this.ports.read(ticket.projectId))!;
    const path = `/repos/${repository.owner}/${repository.name}/issues`;

    let githubIssue: GitHubIssueJson | null = null;
    if (row.attemptAt)
      githubIssue = await this.findPublished(context, ticket, row);
    let sent: { labels: string[]; assignees: string[] } | null = null;
    if (!githubIssue) {
      const labels = ticket.labelIds.flatMap(
        (id) => project.labels.find((l) => l.id === id)?.name ?? [],
      );
      const refused = await this.ensureLabels(context, labels);
      const members = membersOf(workspace);
      const assignees = [
        ...new Set(
          ticket.assignees.flatMap(
            (assignee) => loginOfAssignee(assignee, members) ?? [],
          ),
        ),
      ].slice(0, ASSIGNEE_MAX);
      sent = {
        labels: labels.filter((name) => !refused.includes(name)),
        assignees,
      };
      const body = `${await render(
        ticket.description,
        await this.renderContext(workspace, ticket.id, ticket.description),
      )}\n\n${publishMarker(workspace.id, ticket.id)}`;
      await this.update(row, { attemptAt: this.now() });
      const response = await client.post<GitHubIssueJson>(path, {
        title: ticket.title,
        body,
        labels: sent.labels,
        assignees: sent.assignees,
      });
      if (response.status === 410)
        return this.park(row, "GitHub issues are disabled on this repository.");
      githubIssue = this.expect(response, context).body;
    }
    if (
      stateOfStatus(ticket.statusId, project.statuses) === "CLOSED" &&
      githubIssue.state !== "closed"
    ) {
      const response = await client.patch<GitHubIssueJson>(
        `${path}/${githubIssue.number}`,
        stateRequest(ticket.statusId, project.statuses),
      );
      githubIssue = this.expect(response, context).body;
    }
    const current = ticketOf(await this.ports.read(row.ticketId));
    if (!current || current.github) return this.remove(row);
    await this.tables.putLink({
      workspaceId: binding.workspaceId,
      githubRepoId: binding.githubRepoId,
      number: githubIssue.number,
      ticketId: current.id,
      projectId: current.projectId,
      tracking: "TRACKED",
      stoppedReason: null,
    });
    await this.ports.execute(current.id, [
      await this.engine.linkAction(context, project, githubIssue, current),
    ]);
    await this.remove(row);
    if (sent) {
      const rejected: Rejected[] = [];
      for (const login of sent.assignees)
        if (
          !(githubIssue.assignees ?? []).some(
            (a) => lower(a.login) === lower(login),
          )
        )
          rejected.push({
            field: "assignees",
            value: login,
            message: `GitHub didn't accept: assignee @${login}`,
          });
      if (rejected.length)
        await this.put({
          ticketId: current.id,
          commentId: "",
          dueAt: PARKED,
          queuedAt: this.now(),
          heldFields: [],
          holdReason: null,
          rejected,
          error: null,
          attemptAt: null,
          attempts: 0,
        });
    }
  }

  /** An earlier attempt that may have created the issue: its marker names this ticket. */
  private async findPublished(
    context: RepoContext,
    ticket: TicketView,
    row: QueueRow,
  ): Promise<GitHubIssueJson | null> {
    const { repository, client } = context;
    const since = new Date(row.attemptAt!.getTime() - 60_000);
    const path = `/repos/${repository.owner}/${repository.name}/issues`;
    for (let page = 1; page <= 10; page++) {
      const response = await client.get<GitHubIssueJson[]>(
        path,
        {
          state: "all",
          sort: "updated",
          direction: "desc",
          since: since.toISOString(),
          per_page: 100,
          page,
        },
        { budget: "interactive" },
      );
      for (const githubIssue of this.expect(response, context).body) {
        const marker = publishMarkerOf(githubIssue.body);
        if (
          marker?.workspaceId === context.workspace.id &&
          marker.ticketId === ticket.id
        )
          return githubIssue;
      }
      if (!response.nextPage) break;
    }
    return null;
  }

  private async renderContext(
    workspace: WorkspaceView,
    documentId: string,
    markdown: string,
  ): Promise<RenderContext> {
    return {
      ...(await this.engine.bodyContext(workspace, markdown)),
      connectUrl: connectUrl(),
      attachmentId: (fragment) =>
        this.tables.attachmentId({
          workspaceId: workspace.id,
          documentId,
          attachmentRef:
            /\((attachment:\/\/[^)\s]+)\)/.exec(fragment)?.[1] ?? "",
          markdown: fragment,
        }),
    };
  }

  // ---- Failures ----

  /** A 2xx answer, or a typed error with the message the ticket shows. */
  private expect<T>(
    response: GitHubResponse<T>,
    context: RepoContext,
    what: "githubIssue" | "comment" = "githubIssue",
  ): GitHubResponse<T> {
    if (response.status >= 200 && response.status < 300) return response;
    const name = `${context.repository.owner}/${context.repository.name}`;
    const message = String(
      (response.body as { message?: string } | undefined)?.message ?? "",
    );
    if (response.status === 403) {
      if (/archived/i.test(message))
        throw new PushRefused(`${name} is archived on GitHub`);
      if (what === "comment" && /lock/i.test(message))
        throw new PushRefused("The GitHub issue is locked");
      throw new PushRefused("GitHub refused the change.");
    }
    if (response.status === 404)
      throw new PushRefused(`The GitHub issue can't be read on ${name}.`);
    if (response.status === 410)
      throw new PushRefused(`Issues are disabled on ${name}.`);
    if (response.status === 422)
      throw new PushRefused("GitHub rejected the change.");
    throw new GitHubError(
      "GITHUB_UNAVAILABLE",
      `GitHub answered ${response.status}.`,
    );
  }

  /**
   * 08 "Push queue" failures: a refusal waits for a local change or
   * Retry; a rate limit waits for the reset; a network error or `5xx`
   * retries after 30 s, 2 min, 8 min, 30 min, then hourly for 24 h.
   */
  private async failed(row: QueueRow, error: unknown): Promise<void> {
    const latest = (await this.row(row.ticketId, row.commentId)) ?? row;
    if (error instanceof RateLimited)
      return this.update(latest, { dueAt: error.until });
    if (error instanceof PushRefused) return this.park(latest, error.message);
    const message =
      error instanceof Unauthorized
        ? "Reconnect GitHub to send this."
        : error instanceof GitHubError
          ? error.message
          : "GitHub sync failed.";
    if (!(error instanceof GitHubError))
      logGitHub("push_failed", { error: String(error) }, "error");
    const attempts = latest.attempts + 1;
    const waited = retryElapsed(latest.attempts);
    const delay =
      PUSH_RETRY_MS[attempts - 1] ??
      (waited < PUSH_RETRY_HOURLY_FOR_MS ? HOUR_MS : null);
    await this.update(latest, {
      attempts,
      error: message,
      dueAt: delay == null ? PARKED : new Date(this.now().getTime() + delay),
    });
  }
}

/** How long the retries so far have waited in total. */
function retryElapsed(attempts: number): number {
  let total = 0;
  for (let i = 0; i < attempts; i++) total += PUSH_RETRY_MS[i] ?? HOUR_MS;
  return total;
}

/** A refusal (`403`, `404`, `410`, `422`): no automatic retry. */
export class PushRefused extends Error {}

function patchBody(outgoing: Outgoing, body?: string): Record<string, unknown> {
  return {
    ...(outgoing.title !== undefined ? { title: outgoing.title } : {}),
    ...(body !== undefined ? { body } : {}),
    ...(outgoing.labels !== undefined ? { labels: outgoing.labels } : {}),
    ...(outgoing.assignees !== undefined
      ? { assignees: outgoing.assignees }
      : {}),
    ...(outgoing.state ?? {}),
  };
}

function rowOf(row: {
  ticket_id: string;
  comment_id: string;
  due_at: Date | string;
  queued_at: Date | string;
  held_fields: string;
  hold_reason: string | null;
  rejected: string;
  error: string | null;
  attempt_at: Date | string | null;
  attempts: number | null;
}): QueueRow {
  return {
    ticketId: row.ticket_id,
    commentId: row.comment_id,
    dueAt: new Date(row.due_at),
    queuedAt: new Date(row.queued_at),
    heldFields: JSON.parse(row.held_fields) as SyncedField[],
    holdReason: row.hold_reason as HoldReason | null,
    rejected: JSON.parse(row.rejected) as Rejected[],
    error: row.error,
    attemptAt: row.attempt_at == null ? null : new Date(row.attempt_at),
    attempts: Number(row.attempts ?? 0),
  };
}
