/**
 * The notifier of 11 "How the notifier works": for each operation it works
 * out who is told, then inserts the rows and updates its snapshots in one
 * transaction. It never throws out of `onOperations` (02 "Side effects").
 */
import { deletedDocumentId } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import {
  effectiveWatchers,
  humanOf,
  parseMentions,
  resolveMentions,
  selectRecipients,
  watchInputOf,
  type Candidate,
  type NotificationType,
  type RecipientActor,
} from "../../packages/notify/src/index.js";
import {
  holdsSessions,
  isSession,
  sessionsOf,
  workingSessions,
  type AgentSessionRow,
} from "../../packages/agent-sessions/src/index.js";
import { planOperations } from "../../document-models/plan/policy.js";
import { projectOperations } from "../../document-models/project/policy.js";
import { issueOperations } from "../../document-models/issue/policy.js";
import { workspaceOperations } from "../../document-models/workspace/policy.js";
import {
  DOCUMENT_TYPES,
  ROSTER_TYPE,
  actionType,
  applied,
  errorOf,
  globalStateOf,
  inputOf,
  messageOf,
  operationTime,
  signedByBot,
  signerOf,
  workspaceMoving,
  type Clock,
} from "../shared/index.js";
import {
  Access,
  projectStateOf,
  workspaceStateOf,
  type NotifierDocuments,
  type ProjectAccess,
  type WorkspaceAccess,
} from "./access.js";
import type { DB, Json } from "./schema.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Older than this on arrival, an operation notifies nobody (long offline stretches). */
const STALE_OPERATION_MS = 7 * DAY_MS;
/** A GitHub comment this much older than its processing is backfill. */
const GITHUB_BACKFILL_MS = DAY_MS;
const SYNC_ERROR_MS = DAY_MS;
const STUCK_AFTER_MS = 60 * 60 * 1000;

const BOT_ONLY: Record<string, readonly string[]> = {
  [DOCUMENT_TYPES.issue]: issueOperations.bot,
  [DOCUMENT_TYPES.plan]: planOperations.bot,
  [DOCUMENT_TYPES.project]: projectOperations.bot,
  [DOCUMENT_TYPES.workspace]: workspaceOperations.bot,
};

/** The only bot-signed operations that notify (11 "Recipient rules"). */
const BOT_NOTIFIES = new Set([
  "APPLY_REMOTE",
  "IMPORT_REMOTE_COMMENT",
  "APPLY_REMOTE_COMMENT_EDIT",
  "SET_STATUS",
  "SET_CONFLICT",
  "SET_SYNC_STATUS",
]);

const STALE = /stale[_ ]?revision/i;

/** Agents never receive notifications (11 "Recipient rules" 2), whatever a roster holds. */
const isAgentIdentity = (workspace: WorkspaceAccess, address: string) =>
  workspace.agents.some(
    (agent) =>
      agent.id.toLowerCase() === address ||
      agent.appKey.toLowerCase() === address,
  );

/** The member addresses an operation's input assigns, lower case. */
function assignedBy(type: string, input: Record<string, unknown>): string[] {
  const values: unknown =
    type === "ADD_ASSIGNEE"
      ? [input]
      : type === "APPLY_REMOTE"
        ? input.addAssignees
        : type === "INIT_ISSUE"
          ? input.assignees
          : undefined;
  if (!Array.isArray(values)) return [];
  return values.flatMap((value) => {
    const address = (value as { address?: unknown } | null)?.address;
    return typeof address === "string" && address !== ""
      ? [address.toLowerCase()]
      : [];
  });
}

type Actor = { address?: string | null; appKey?: string | null } | null;

type CommentState = {
  id: string;
  parentId?: string | null;
  deletedAt?: string | null;
  body: string;
  author: Actor;
  internal?: boolean;
  github?: { authorLogin?: string } | null;
};

type IssueState = {
  projectId: string;
  statusId: string;
  description: string;
  createdBy?: Actor;
  assignees: { address?: string | null }[];
  agent?: { agentId: string; since: string; note?: string | null } | null;
  agents?: AgentSessionRow[] | null;
  comments: CommentState[];
  watchers: { address: string; subscribed: boolean }[];
  github?: { conflict?: { fields: string[] } | null } | null;
};

type PlanState = {
  issueId: string;
  body: string;
  revision: number;
  reviewStatus: string;
  createdBy?: Actor;
  comments: {
    id: string;
    parentId?: string | null;
    body: string;
    author: Actor;
    deletedAt?: string | null;
  }[];
};

type ActorRow = {
  actor_kind: string;
  actor_address: string | null;
  agent_id: string | null;
  actor_label: string | null;
};

type Detail = {
  issue_id?: string | null;
  plan_id?: string | null;
  comment_id?: string | null;
  payload: Json;
};

const SYSTEM: ActorRow = {
  actor_kind: "BOT",
  actor_address: null,
  agent_id: null,
  actor_label: null,
};

/** Everything one operation's rows are built from. */
type Draft = {
  workspace: WorkspaceAccess;
  project: ProjectAccess | undefined;
  driveId: string;
  operationId: string;
  fresh: boolean;
  row: ActorRow;
  actor: RecipientActor;
  candidates: Candidate[];
  details: Partial<Record<NotificationType, Detail>>;
  /** The row's source operation id when it isn't the operation's. */
  sourceId?: string;
  bot: boolean;
  human: string | null;
};

type Listener = (workspaceId: string, addresses: readonly string[]) => void;

/**
 * Edits carry no old text, so for an issue the notifier hasn't seen yet the
 * first one only records its mentions: what an edited text already mentions
 * isn't news (11 "never replays old history").
 */
const ISSUE_TEXT_EDITS: ReadonlySet<string> = new Set([
  "EDIT_COMMENT",
  "APPLY_REMOTE_COMMENT_EDIT",
  "SET_DESCRIPTION",
  "APPLY_REMOTE",
]);

export class NotifierEngine {
  private readonly listeners = new Set<Listener>();
  private readonly db: Kysely<DB>;
  private readonly clock: Clock;
  private readonly hostKey: () => string | undefined;
  private readonly docs: NotifierDocuments;
  readonly access: Access;

  constructor(
    db: Kysely<DB>,
    docs: NotifierDocuments,
    clock: Clock,
    hostKey: () => string | undefined,
  ) {
    this.db = db;
    this.docs = docs;
    this.clock = clock;
    this.hostKey = hostKey;
    this.access = new Access(db, docs, clock);
  }

  onChanged(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private announce(workspaceId: string, addresses: string[]): void {
    if (addresses.length === 0) return;
    for (const listener of this.listeners) {
      try {
        listener(workspaceId, addresses);
      } catch {
        // The rows are committed; a failing subscriber must not fail the operation.
      }
    }
  }

  async onOperations(operations: OperationWithContext[]): Promise<void> {
    for (const entry of operations) {
      try {
        await this.handle(entry, false);
      } catch (error) {
        await this.recordError(entry, error);
      }
    }
  }

  /** Records a failed job, once per operation, with the operation kept for Retry. */
  private async recordError(
    entry: OperationWithContext | null,
    error: unknown,
    documentId = entry?.context.documentId ?? "",
  ) {
    try {
      const operationId = entry?.operation.id ?? null;
      const workspaceId = entry ? await this.workspaceOf(entry) : null;
      if (operationId)
        await this.db
          .deleteFrom("notifier_errors")
          .where("document_id", "=", documentId)
          .where("operation_id", "=", operationId)
          .execute();
      await this.db
        .insertInto("notifier_errors")
        .values({
          document_id: documentId,
          workspace_id: workspaceId,
          operation_id: operationId,
          entry: entry ? (JSON.parse(JSON.stringify(entry)) as never) : null,
          error: messageOf(error),
          at: this.clock.now(),
        })
        .execute();
    } catch {
      // Nothing else holds the error when its table can't be written.
    }
  }

  /**
   * The workspace an operation belongs to, when it can be told; null
   * otherwise. The document's own state comes first; when a store outage
   * hides the project, the snapshots the notifier kept answer.
   */
  private async workspaceOf(
    entry: OperationWithContext,
  ): Promise<string | null> {
    const { documentType, documentId } = entry.context;
    try {
      const state = globalStateOf<{
        workspaceId?: string;
        projectId?: string;
        issueId?: string;
      }>(entry);
      if (documentType === DOCUMENT_TYPES.workspace) return documentId;
      if (documentType === DOCUMENT_TYPES.project && state?.workspaceId)
        return state.workspaceId;
      if (documentType === ROSTER_TYPE)
        return (await this.access.rosterWorkspace(documentId)) ?? null;
      let projectId = state?.projectId;
      if (documentType === DOCUMENT_TYPES.plan && state?.issueId)
        projectId = (
          (await this.docs.read(state.issueId))?.state.global as
            | { projectId?: string }
            | undefined
        )?.projectId;
      const project = projectId
        ? await this.access.project(projectId)
        : undefined;
      if (project) return project.workspaceId;
    } catch {
      // Fall through to the snapshots.
    }
    try {
      let issueId: string | undefined;
      if (documentType === DOCUMENT_TYPES.issue) issueId = documentId;
      if (documentType === DOCUMENT_TYPES.plan)
        issueId = (
          await this.db
            .selectFrom("notifier_plan")
            .select("issue_id")
            .where("plan_id", "=", documentId)
            .executeTakeFirst()
        )?.issue_id;
      if (!issueId) return null;
      return (
        (
          await this.db
            .selectFrom("notifier_issue")
            .select("workspace_id")
            .where("issue_id", "=", issueId)
            .executeTakeFirst()
        )?.workspace_id ?? null
      );
    } catch {
      return null;
    }
  }

  /** Reprocesses the failed jobs of a workspace in the order they failed (11 "How the notifier works"). */
  async retry(
    workspaceId: string,
  ): Promise<{ retried: number; failed: number }> {
    const rows = await this.db
      .selectFrom("notifier_errors")
      .selectAll()
      .where("entry", "is not", null)
      .where("workspace_id", "=", workspaceId)
      .orderBy("at")
      .execute();
    let failed = 0;
    for (const row of rows) {
      const entry = row.entry as unknown as OperationWithContext;
      await this.db
        .deleteFrom("notifier_errors")
        .where("document_id", "=", row.document_id)
        .where("operation_id", "=", row.operation_id)
        .execute();
      try {
        await this.handle(entry, true);
      } catch (error) {
        failed += 1;
        await this.recordError(entry, error);
      }
    }
    return { retried: rows.length - failed, failed };
  }

  private async handle(
    entry: OperationWithContext,
    replay: boolean,
  ): Promise<void> {
    const { documentType } = entry.context;
    if (documentType === ROSTER_TYPE) return this.roster(entry);
    const deleted = deletedDocumentId(entry);
    if (deleted !== undefined) return this.deleted(deleted, documentType);
    if (entry.context.scope !== "global") return;
    if (documentType === DOCUMENT_TYPES.workspace) return this.workspace(entry);
    if (documentType === DOCUMENT_TYPES.project) return this.project(entry);
    if (documentType === DOCUMENT_TYPES.issue) return this.issue(entry, replay);
    if (documentType === DOCUMENT_TYPES.plan) return this.plan(entry, replay);
  }

  /**
   * Roster membership counts only from the bot's operations (04 "Roles as
   * rosters"): its `ADD_MEMBER` and `REMOVE_MEMBER` change the stored list,
   * and an applied operation from any other signer is forged.
   */
  private async roster(entry: OperationWithContext) {
    if (!applied(entry)) return;
    const rosterId = entry.context.documentId;
    const workspace = await this.access.rosterWorkspace(rosterId);
    if (!workspace) {
      const members = globalStateOf<{ members?: string[] }>(entry)?.members;
      if (members) await this.access.refreshRoster(rosterId, members);
      return;
    }
    const access = await this.access.workspace(workspace);
    if (!access) return;
    const bot = signedByBot(signerOf(entry), access.bot, operationTime(entry));
    if (!bot) {
      const owned = await this.owned(workspace);
      if (owned) await this.forged(entry, owned, undefined, {});
      return;
    }
    const address = inputOf<{ address?: string }>(entry).address?.toLowerCase();
    const type = actionType(entry);
    if (!address || (type !== "ADD_MEMBER" && type !== "REMOVE_MEMBER")) return;
    const members = new Set(await this.access.roster(rosterId));
    if (type === "ADD_MEMBER") members.add(address);
    else members.delete(address);
    await this.access.refreshRoster(rosterId, [...members]);
  }

  /** A deleted issue or plan hides its items (11 "Inbox"); a redelivery can't bring them back. */
  private async deleted(documentId: string, documentType: string) {
    const now = this.clock.now();
    const issue = documentType === DOCUMENT_TYPES.issue;
    if (!issue && documentType !== DOCUMENT_TYPES.plan) return;
    const affected = await this.db
      .selectFrom("notifications")
      .select(["workspace_id", "address"])
      .distinct()
      .where(issue ? "issue_id" : "plan_id", "=", documentId)
      .where("deleted_at", "is", null)
      .execute();
    await this.db
      .updateTable("notifications")
      .set({ deleted_at: now })
      .where(issue ? "issue_id" : "plan_id", "=", documentId)
      .where("deleted_at", "is", null)
      .execute();
    if (issue)
      await this.db
        .deleteFrom("notifier_issue")
        .where("issue_id", "=", documentId)
        .execute();
    else
      await this.db
        .deleteFrom("notifier_plan")
        .where("plan_id", "=", documentId)
        .execute();
    await this.db
      .deleteFrom("notifier_mentions")
      .where("document_id", "=", documentId)
      .execute();
    const byWorkspace = new Map<string, string[]>();
    for (const { workspace_id, address } of affected)
      byWorkspace.set(workspace_id, [
        ...(byWorkspace.get(workspace_id) ?? []),
        address,
      ]);
    for (const [workspaceId, addresses] of byWorkspace)
      this.announce(workspaceId, addresses);
  }

  // ---- Context ----

  /** The operation's own `at`, else its stored time. */
  private timeOf(entry: OperationWithContext): Date {
    const at = (inputOf<{ at?: string }>(entry) ?? {}).at;
    const parsed = at ? new Date(at) : undefined;
    return parsed && !Number.isNaN(parsed.getTime())
      ? parsed
      : operationTime(entry);
  }

  /** The workspace of a document, only when this Switchboard owns it (Q27). */
  private async owned(workspaceId: string | undefined) {
    if (!workspaceId || workspaceMoving(workspaceId)) return undefined;
    const workspace = await this.access.workspace(workspaceId);
    return workspace && workspace.bot.current === this.hostKey()
      ? workspace
      : undefined;
  }

  private async draft(
    entry: OperationWithContext,
    workspace: WorkspaceAccess,
    project: ProjectAccess | undefined,
  ): Promise<Draft> {
    const signer = signerOf(entry);
    const agent = workspace.agents.find((a) => a.appKey === signer.appKey);
    const bot = signedByBot(signer, workspace.bot, operationTime(entry));
    const base = {
      workspace,
      project,
      driveId:
        (await this.access.driveOf(entry.context.documentId)) ??
        workspace.driveId,
      operationId: entry.operation.id,
      fresh:
        this.clock.nowMs() - this.timeOf(entry).getTime() <= STALE_OPERATION_MS,
      candidates: [],
      details: {},
    };
    if (agent)
      return {
        ...base,
        bot: false,
        human: agent.onBehalfOf,
        row: {
          actor_kind: "AGENT",
          actor_address: agent.onBehalfOf,
          agent_id: agent.id,
          actor_label: agent.label,
        },
        actor: { kind: "AGENT", address: null, human: agent.onBehalfOf },
      };
    if (bot)
      return {
        ...base,
        bot: true,
        human: null,
        row: SYSTEM,
        actor: { kind: "BOT", address: null },
      };
    return {
      ...base,
      bot: false,
      human: signer.address,
      row: {
        actor_kind: "HUMAN",
        actor_address: signer.address,
        agent_id: null,
        actor_label: null,
      },
      actor: { kind: "HUMAN", address: signer.address },
    };
  }

  private forgedBy(entry: OperationWithContext, bot: boolean): boolean {
    return (
      !bot &&
      applied(entry) &&
      (BOT_ONLY[entry.context.documentType] ?? []).includes(actionType(entry))
    );
  }

  // ---- Writing ----

  /** Inserts the rows of `draft` and returns the addresses that got one. */
  private async insert(
    trx: Kysely<DB>,
    draft: Draft,
    eligible: (address: string) => boolean,
    system = false,
  ): Promise<string[]> {
    if (!draft.fresh) return [];
    const picked = selectRecipients(
      draft.candidates,
      system ? { kind: "BOT", address: null } : draft.actor,
      eligible,
    );
    const now = this.clock.now();
    const rows = picked.flatMap(({ address, type }) => {
      const detail = draft.details[type];
      if (!detail) return [];
      return [
        {
          id: randomUUID(),
          workspace_id: draft.workspace.id,
          drive_id: draft.driveId,
          address,
          project_id: draft.project?.id ?? null,
          issue_id: detail.issue_id ?? null,
          plan_id: detail.plan_id ?? null,
          comment_id: detail.comment_id ?? null,
          type,
          ...draft.row,
          source_operation_id: draft.sourceId ?? draft.operationId,
          payload: detail.payload as never,
          read_at: null,
          snoozed_until: null,
          deleted_at: null,
          created_at: now,
        },
      ];
    });
    if (rows.length === 0) return [];
    const inserted = await trx
      .insertInto("notifications")
      .values(rows)
      .onConflict((oc) =>
        oc.columns(["address", "source_operation_id"]).doNothing(),
      )
      .returning("address")
      .execute();
    return inserted.map((row) => row.address);
  }

  /** The members a text mentions that it hasn't told before (once per member per text). */
  private async newMentions(
    trx: Kysely<DB>,
    documentId: string,
    textKey: string,
    text: string,
    workspace: WorkspaceAccess,
  ): Promise<string[]> {
    const addresses = resolveMentions(parseMentions(text), workspace.members);
    if (addresses.length === 0) return [];
    const inserted = await trx
      .insertInto("notifier_mentions")
      .values(
        addresses.map((address) => ({
          document_id: documentId,
          text_key: textKey,
          address,
        })),
      )
      .onConflict((oc) => oc.doNothing())
      .returning("address")
      .execute();
    return inserted.map((row) => row.address);
  }

  private watchers(
    state: IssueState,
    workspace: WorkspaceAccess,
    readers: Set<string>,
  ): string[] {
    const input = watchInputOf(state, {
      members: workspace.members,
      agents: workspace.agents,
    });
    return effectiveWatchers(input, {
      memberAutoWatch: Object.fromEntries(
        workspace.members.map((m) => [m.address, m.autoWatch]),
      ),
      workspaceAutoWatch: workspace.autoWatch,
      isEligible: (address) => readers.has(address.toLowerCase()),
    }).map((w) => w.address);
  }

  private async tell(
    draft: Draft,
    readers: Set<string>,
    snapshot?: (trx: Kysely<DB>) => Promise<void>,
    prepare?: (trx: Kysely<DB>) => Promise<void>,
    system = false,
  ) {
    const touched = await this.db.transaction().execute(async (trx) => {
      await prepare?.(trx);
      const inserted = await this.insert(
        trx,
        draft,
        (address) =>
          readers.has(address) && !isAgentIdentity(draft.workspace, address),
        system,
      );
      await snapshot?.(trx);
      return inserted;
    });
    this.announce(draft.workspace.id, touched);
  }

  // ---- Workspace and project documents ----

  private async workspace(entry: OperationWithContext) {
    const state = workspaceStateOf(entry);
    if (!state) return;
    const id = entry.context.documentId;
    const known = await this.access.knownWorkspace(id);
    if (
      known &&
      this.forgedBy(
        entry,
        signedByBot(signerOf(entry), known.bot, operationTime(entry)),
      )
    )
      return this.forged(entry, known, undefined, {});
    await this.access.refreshWorkspace(id, state);
  }

  private async project(entry: OperationWithContext) {
    const state = projectStateOf(entry);
    if (!state?.workspaceId) return;
    const projectId = entry.context.documentId;
    const workspace = await this.owned(state.workspaceId);
    if (!workspace) return;
    const draft = await this.draft(entry, workspace, undefined);
    if (this.forgedBy(entry, draft.bot))
      return this.forged(entry, workspace, undefined, {});
    const project = await this.access.refreshProject(projectId, state);
    draft.project = project;
    if (
      actionType(entry) !== "SET_SYNC_STATUS" ||
      !applied(entry) ||
      !draft.bot
    )
      return;
    const { repositoryId, lastError } = inputOf<{
      repositoryId: string;
      lastError?: string | null;
    }>(entry);
    if (lastError === undefined) return;
    const readers = await this.access.readers(workspace, project);
    const admins = await this.access.admins(workspace);
    const repository = state.repositories?.find((r) => r.id === repositoryId);
    await this.tell(
      draft,
      readers,
      undefined,
      async (trx) => {
        const row = await trx
          .selectFrom("notifier_repository")
          .selectAll()
          .where("repository_id", "=", repositoryId)
          .executeTakeFirst();
        const now = this.clock.now();
        const notifiedAt = row?.notified_at ? new Date(row.notified_at) : null;
        const due =
          !notifiedAt || now.getTime() - notifiedAt.getTime() >= SYNC_ERROR_MS;
        const tell = !row?.last_error && !!lastError && due;
        const kept = tell ? now : notifiedAt;
        await trx
          .insertInto("notifier_repository")
          .values({
            repository_id: repositoryId,
            last_error: lastError || null,
            notified_at: kept,
          })
          .onConflict((oc) =>
            oc.column("repository_id").doUpdateSet({
              last_error: lastError || null,
              notified_at: kept,
            }),
          )
          .execute();
        if (!tell) return;
        draft.candidates = admins.map((address) => ({
          address,
          type: "sync_error" as const,
        }));
        draft.details.sync_error = {
          payload: {
            repositoryId,
            repository: repository
              ? `${repository.owner}/${repository.name}`
              : repositoryId,
            error: lastError,
          },
        };
      },
      true,
    );
  }

  /** A bot-only operation the bot didn't sign: only owners and admins hear of it (11 `forged_operation`). */
  private async forged(
    entry: OperationWithContext,
    workspace: WorkspaceAccess,
    project: ProjectAccess | undefined,
    ids: { issue_id?: string; plan_id?: string },
  ) {
    const signer = signerOf(entry);
    const draft = await this.draft(entry, workspace, project);
    draft.row = {
      actor_kind: "HUMAN",
      actor_address: signer.address,
      agent_id: null,
      actor_label: signer.appKey,
    };
    const readers = await this.access.readers(workspace, project);
    const admins = await this.access.admins(workspace);
    draft.candidates = admins.map((address) => ({
      address,
      type: "forged_operation" as const,
    }));
    draft.details.forged_operation = {
      ...ids,
      payload: {
        documentId: entry.context.documentId,
        documentType: entry.context.documentType,
        operationType: actionType(entry),
      },
    };
    await this.tell(draft, readers, undefined, undefined, true);
  }

  /** `edit_not_applied`: a stored edit that lost the merge, told to its author or the human behind its agent. */
  private async editNotApplied(
    draft: Draft,
    readers: Set<string>,
    ids: { issue_id: string; plan_id?: string },
    target: "description" | "plan",
  ) {
    if (!draft.human) return;
    draft.row = SYSTEM;
    draft.candidates = [{ address: draft.human, type: "edit_not_applied" }];
    draft.details.edit_not_applied = {
      ...ids,
      payload: { target, error: "StaleRevision" },
    };
    await this.tell(draft, readers, undefined, undefined, true);
  }

  // ---- Issues ----

  private async issue(entry: OperationWithContext, replay: boolean) {
    const state = globalStateOf<IssueState>(entry);
    if (!state?.projectId) return;
    const issueId = entry.context.documentId;
    const project = await this.access.project(state.projectId);
    const workspace = await this.owned(project?.workspaceId);
    if (!project || !workspace) return;
    const draft = await this.draft(entry, workspace, project);
    const type = actionType(entry);
    const readers = await this.access.readers(workspace, project);

    if (!applied(entry)) {
      if (type === "SET_DESCRIPTION" && STALE.test(errorOf(entry) ?? ""))
        await this.editNotApplied(
          draft,
          readers,
          { issue_id: issueId },
          "description",
        );
      return;
    }
    if (this.forgedBy(entry, draft.bot))
      return this.forged(entry, workspace, project, { issue_id: issueId });

    const before = await this.db
      .selectFrom("notifier_issue")
      .selectAll()
      .where("issue_id", "=", issueId)
      .executeTakeFirst();
    // An operation older than the snapshot is a redelivery, or a Retry: it may tell, never rewind.
    const behind =
      before !== undefined && entry.operation.index <= before.head_index;
    if (behind && !replay) return;
    const input = inputOf<Record<string, unknown>>(entry);
    const memberAddresses = new Set(workspace.members.map((m) => m.address));
    const assignees = state.assignees
      .map((a) => a.address?.toLowerCase())
      .filter((a): a is string => !!a && memberAddresses.has(a));
    // node-postgres encodes a bare empty array as "{}" in a jsonb
    // parameter. Older hosts can have that empty object in the snapshot.
    const previous = before?.assignees;
    if (previous && !Array.isArray(previous) && Object.keys(previous).length)
      throw new Error("Invalid notifier assignee snapshot");
    const known = new Set(Array.isArray(previous) ? previous : []);
    const added = [
      ...new Set(
        assignedBy(type, input).filter(
          (a) => assignees.includes(a) && !known.has(a),
        ),
      ),
    ];
    const watchers = () => this.watchers(state, workspace, readers);
    const comment = state.comments.find((c) => c.id === input.id);
    // Issues the bot creates (GitHub import) notify nobody; other bot writes only the listed ones.
    const silent =
      (draft.bot && !BOT_NOTIFIES.has(type)) ||
      (draft.bot && type === "INIT_ISSUE");
    const github =
      type === "IMPORT_REMOTE_COMMENT" || type === "APPLY_REMOTE_COMMENT_EDIT";

    if (!silent) {
      if (
        ["INIT_ISSUE", "ADD_ASSIGNEE", "APPLY_REMOTE"].includes(type) &&
        added.length > 0
      ) {
        for (const address of added)
          draft.candidates.push({ address, type: "assigned" });
        draft.details.assigned = { issue_id: issueId, payload: {} };
      }
      if (
        (type === "SET_STATUS" || type === "APPLY_REMOTE") &&
        (before ? before.status_id !== state.statusId : type === "SET_STATUS")
      ) {
        for (const address of watchers())
          draft.candidates.push({ address, type: "status_changed" });
        draft.details.status_changed = {
          issue_id: issueId,
          payload: {
            fromStatusId: before?.status_id ?? null,
            toStatusId: state.statusId,
          },
        };
      }
      const started =
        type === "SET_AGENT"
          ? agentStarted(state, input, before?.agent_id ?? null)
          : null;
      if (started) {
        for (const address of [...watchers(), ...assignees])
          draft.candidates.push({ address, type: "agent_started" });
        draft.details.agent_started = {
          issue_id: issueId,
          payload: {
            agentId: started.agentId,
            ...(started.sessionId ? { sessionId: started.sessionId } : {}),
            ...(started.note ? { note: started.note } : {}),
          },
        };
      }
      if (type === "SET_CONFLICT" && state.github?.conflict) {
        const people = assignees.length > 0 ? assignees : watchers();
        for (const address of people.length > 0
          ? people
          : await this.access.admins(workspace))
          draft.candidates.push({ address, type: "github_conflict" });
        draft.details.github_conflict = {
          issue_id: issueId,
          payload: { fields: state.github.conflict.fields },
        };
      }
      if (github) {
        if (
          this.clock.nowMs() - this.timeOf(entry).getTime() >
          GITHUB_BACKFILL_MS
        )
          draft.fresh = false;
        const login = comment?.github?.authorLogin;
        draft.row = {
          actor_kind: "GITHUB",
          actor_address: null,
          agent_id: null,
          actor_label: login ?? null,
        };
        draft.actor = {
          kind: "GITHUB",
          address: null,
          mappedMember:
            workspace.members.find(
              (m) =>
                login && m.githubLogin?.toLowerCase() === login.toLowerCase(),
            )?.address ?? null,
        };
      }
      if (
        (type === "ADD_COMMENT" || type === "IMPORT_REMOTE_COMMENT") &&
        comment
      ) {
        for (const address of watchers())
          draft.candidates.push({ address, type: "commented" });
        draft.details.commented = {
          issue_id: issueId,
          comment_id: comment.id,
          payload: { reply: !!comment.parentId, internal: !!comment.internal },
        };
      }
    }

    // The agent stored working, however long it went without a report:
    // agentStarted compares an Issue v1's next agent with it, and an agent
    // that reports again after going quiet resumes rather than starts.
    const agentId =
      sessionsOf(state).find((session) => session.state === "WORKING")
        ?.agentId ?? null;
    await this.tell(
      draft,
      readers,
      behind
        ? undefined
        : async (trx) => {
            await trx
              .insertInto("notifier_issue")
              .values({
                issue_id: issueId,
                workspace_id: workspace.id,
                project_id: state.projectId,
                status_id: state.statusId,
                assignees: JSON.stringify(assignees),
                agent_id: agentId,
                watchers: "[]",
                head_index: entry.operation.index,
              })
              .onConflict((oc) =>
                oc.column("issue_id").doUpdateSet({
                  project_id: state.projectId,
                  status_id: state.statusId,
                  assignees: JSON.stringify(assignees),
                  agent_id: agentId,
                  head_index: entry.operation.index,
                }),
              )
              .execute();
          },
      async (trx) => {
        if (type === "ADD_REACTION" && comment)
          await this.reaction(
            trx,
            draft,
            issueId,
            comment,
            typeof input.emoji === "string" ? input.emoji : "",
            workspace,
          );
        // Silent operations still record what they mention, so a later edit can't tell it as new.
        const own = new Set<string>();
        const mention = async (
          textKey: string,
          text: string,
          place: string,
        ) => {
          own.add(textKey);
          const mentioned = await this.newMentions(
            trx,
            issueId,
            textKey,
            text,
            workspace,
          );
          if (silent || (!before && ISSUE_TEXT_EDITS.has(type))) return;
          for (const address of mentioned)
            draft.candidates.push({ address, type: "mentioned" });
          if (mentioned.length > 0)
            draft.details.mentioned = {
              issue_id: issueId,
              comment_id: place === "description" ? null : comment?.id,
              payload: { in: place },
            };
        };
        if (
          comment &&
          [
            "ADD_COMMENT",
            "EDIT_COMMENT",
            "IMPORT_REMOTE_COMMENT",
            "APPLY_REMOTE_COMMENT_EDIT",
          ].includes(type)
        )
          await mention(`comment:${comment.id}`, comment.body, "comment");
        if (["INIT_ISSUE", "SET_DESCRIPTION", "APPLY_REMOTE"].includes(type))
          await mention("description", state.description, "description");
        // An issue the notifier hasn't seen yet: what it already mentions isn't news.
        if (!before) {
          const texts = [
            ["description", state.description],
            ...state.comments
              .filter((c) => !c.deletedAt)
              .map((c) => [`comment:${c.id}`, c.body] as const),
          ] as const;
          for (const [textKey, text] of texts)
            if (!own.has(textKey))
              await this.newMentions(trx, issueId, textKey, text, workspace);
        }
      },
    );
  }

  /** `reacted`: the comment's author, once per reacting person per undeleted comment notification. */
  private async reaction(
    trx: Kysely<DB>,
    draft: Draft,
    issueId: string,
    comment: CommentState,
    emoji: string,
    workspace: WorkspaceAccess,
  ) {
    const byAgent = workspace.agents.some(
      (a) => a.appKey === comment.author?.appKey,
    );
    const author = humanOf(comment.author, workspace.agents);
    if (!author || byAgent || draft.bot) return;
    const taken = await trx
      .selectFrom("notifications")
      .select("id")
      .where("address", "=", author)
      .where("comment_id", "=", comment.id)
      .where("type", "=", "reacted")
      .where("actor_address", "=", draft.row.actor_address)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    if (taken) return;
    draft.candidates.push({ address: author, type: "reacted" });
    draft.details.reacted = {
      issue_id: issueId,
      comment_id: comment.id,
      payload: { emoji },
    };
  }

  // ---- Plans ----

  private async plan(entry: OperationWithContext, replay: boolean) {
    const state = globalStateOf<PlanState>(entry);
    if (!state?.issueId) return;
    const planId = entry.context.documentId;
    const issue = (await this.docs.read(state.issueId))?.state.global as
      | IssueState
      | undefined;
    if (!issue?.projectId) return;
    const project = await this.access.project(issue.projectId);
    const workspace = await this.owned(project?.workspaceId);
    if (!project || !workspace) return;
    const draft = await this.draft(entry, workspace, project);
    const type = actionType(entry);
    const readers = await this.access.readers(workspace, project);
    const ids = { issue_id: state.issueId, plan_id: planId };

    if (!applied(entry)) {
      if (type === "UPDATE_PLAN" && STALE.test(errorOf(entry) ?? ""))
        await this.editNotApplied(draft, readers, ids, "plan");
      return;
    }
    if (this.forgedBy(entry, draft.bot))
      return this.forged(entry, workspace, project, ids);

    const before = await this.db
      .selectFrom("notifier_plan")
      .selectAll()
      .where("plan_id", "=", planId)
      .executeTakeFirst();
    const behind =
      before !== undefined && entry.operation.index <= before.head_index;
    if (behind && !replay) return;
    const input = inputOf<{ reviewStatus?: string; id?: string }>(entry);
    const author = humanOf(state.createdBy, workspace.agents);
    const comment = state.comments.find((c) => c.id === input.id);

    if (!draft.bot) {
      if (
        type === "UPDATE_PLAN" &&
        input.reviewStatus === "READY" &&
        before?.review_status !== "READY"
      ) {
        const assignees = issue.assignees.flatMap((a) =>
          a.address ? [a.address.toLowerCase()] : [],
        );
        const people = [
          ...this.watchers(issue, workspace, readers),
          ...assignees,
          ...(draft.human ? [draft.human] : []),
        ];
        for (const address of people)
          draft.candidates.push({ address, type: "plan_ready" });
        draft.details.plan_ready = {
          ...ids,
          payload: { revision: state.revision },
        };
      }
      if (type === "ADD_PLAN_COMMENT" && comment) {
        const root = comment.parentId ?? comment.id;
        const thread = comment.parentId
          ? state.comments.filter(
              (c) => (c.id === root || c.parentId === root) && !c.deletedAt,
            )
          : [];
        const people = [
          author,
          ...thread.map((c) => humanOf(c.author, workspace.agents)),
        ].filter((a): a is string => !!a);
        for (const address of people)
          draft.candidates.push({ address, type: "plan_commented" });
        draft.details.plan_commented = {
          ...ids,
          comment_id: comment.id,
          payload: { reply: !!comment.parentId },
        };
      }
    }

    await this.tell(
      draft,
      readers,
      behind
        ? undefined
        : async (trx) => {
            await trx
              .insertInto("notifier_plan")
              .values({
                plan_id: planId,
                issue_id: state.issueId,
                review_status: state.reviewStatus,
                author_address: author,
                head_index: entry.operation.index,
              })
              .onConflict((oc) =>
                oc.column("plan_id").doUpdateSet({
                  issue_id: state.issueId,
                  review_status: state.reviewStatus,
                  author_address: author,
                  head_index: entry.operation.index,
                }),
              )
              .execute();
          },
      async (trx) => {
        const own = new Set<string>();
        const mention = async (
          textKey: string,
          text: string,
          place: string,
          commentId?: string,
        ) => {
          own.add(textKey);
          const mentioned = await this.newMentions(
            trx,
            planId,
            textKey,
            text,
            workspace,
          );
          if (draft.bot || (!before && type === "UPDATE_PLAN")) return;
          for (const address of mentioned)
            draft.candidates.push({ address, type: "mentioned" });
          if (mentioned.length > 0)
            draft.details.mentioned = {
              ...ids,
              comment_id: commentId ?? null,
              payload: { in: place },
            };
        };
        if (type === "INIT_PLAN" || type === "UPDATE_PLAN")
          await mention("plan", state.body, "plan");
        if (type === "ADD_PLAN_COMMENT" && comment)
          await mention(
            `plan_comment:${comment.id}`,
            comment.body,
            "plan_comment",
            comment.id,
          );
        // A plan the notifier hasn't seen yet: what it already mentions isn't news.
        if (!before) {
          const texts = [
            ["plan", state.body],
            ...state.comments
              .filter((c) => !c.deletedAt)
              .map((c) => [`plan_comment:${c.id}`, c.body] as const),
          ] as const;
          for (const [textKey, text] of texts)
            if (!own.has(textKey))
              await this.newMentions(trx, planId, textKey, text, workspace);
        }
      },
    );
  }

  // ---- The sync watch (R5) ----

  /**
   * One pass of 11 "How the notifier works", the sync watch: a document in
   * sync ERROR for over an hour tells the workspace's owners and admins, once
   * a day while it stays stuck. The platform gives no ERROR timestamp, so
   * `notifier_sync_errors` keeps when the notifier first saw the document.
   */
  async syncWatch(
    stuck: readonly { documentId: string; since?: Date }[],
  ): Promise<void> {
    const now = this.clock.now();
    const ids = stuck.map((s) => s.documentId);
    const gone = this.db.deleteFrom("notifier_sync_errors");
    await (
      ids.length > 0 ? gone.where("document_id", "not in", ids) : gone
    ).execute();
    for (const { documentId, since } of stuck) {
      try {
        await this.db
          .insertInto("notifier_sync_errors")
          .values({ document_id: documentId, first_seen_at: since ?? now })
          .onConflict((oc) => oc.doNothing())
          .execute();
        const seen = await this.db
          .selectFrom("notifier_sync_errors")
          .select("first_seen_at")
          .where("document_id", "=", documentId)
          .executeTakeFirstOrThrow();
        const first = new Date(seen.first_seen_at);
        if (now.getTime() - first.getTime() > STUCK_AFTER_MS)
          await this.stuck(documentId, first, now);
      } catch (error) {
        await this.recordError(null, error, documentId);
      }
    }
  }

  private async stuck(documentId: string, since: Date, now: Date) {
    const document = await this.docs.read(documentId);
    const type = document?.header.documentType;
    if (type !== DOCUMENT_TYPES.issue && type !== DOCUMENT_TYPES.plan) return;
    const state = document?.state.global as
      | { projectId?: string; issueId?: string }
      | undefined;
    let projectId = state?.projectId;
    if (type === DOCUMENT_TYPES.plan && state?.issueId)
      projectId = (
        (await this.docs.read(state.issueId))?.state.global as
          | { projectId?: string }
          | undefined
      )?.projectId;
    const project = projectId
      ? await this.access.project(projectId)
      : undefined;
    const workspace = await this.owned(project?.workspaceId);
    if (!project || !workspace) return;
    const readers = await this.access.readers(workspace, project);
    const admins = await this.access.admins(workspace);
    const ids =
      type === DOCUMENT_TYPES.issue
        ? { issue_id: documentId }
        : { issue_id: state?.issueId, plan_id: documentId };
    const draft: Draft = {
      workspace,
      project,
      driveId: (await this.access.driveOf(documentId)) ?? workspace.driveId,
      operationId: "",
      sourceId: `sync_stuck:${documentId}:${now.toISOString().slice(0, 10)}`,
      fresh: true,
      row: SYSTEM,
      actor: { kind: "BOT", address: null },
      bot: true,
      human: null,
      candidates: admins.map((address) => ({
        address,
        type: "sync_stuck" as const,
      })),
      details: {
        sync_stuck: {
          ...ids,
          payload: {
            documentId,
            documentType: type,
            since: since.toISOString(),
          },
        },
      },
    };
    await this.tell(draft, readers, undefined, undefined, true);
  }
}

/**
 * The session an issue's `SET_AGENT` started for an agent that wasn't
 * working on it (11 "Event types", `agent_started`), or null. On Issue v2
 * that is a session working since the operation's `at` whose agent has no
 * other session working at `at`; on Issue v1, an agent other than the one before.
 */
export function agentStarted(
  state: Pick<IssueState, "agent" | "agents">,
  input: Record<string, unknown>,
  agentBefore: string | null,
): AgentSessionRow | null {
  if (!holdsSessions(state)) {
    const current = sessionsOf(state)[0];
    return current && current.agentId !== agentBefore ? current : null;
  }
  if (input.state === "FINISHED" || typeof input.at !== "string") return null;
  // A session with no report for 30 minutes no longer counts as working.
  const working = workingSessions(state, input.at);
  const row = working.find((session) =>
    isSession(session, input.agentId, input.sessionId),
  );
  if (!row || row.startedAt !== input.at) return null;
  return working.some(
    (session) => session !== row && session.agentId === row.agentId,
  )
    ? null
    : row;
}
