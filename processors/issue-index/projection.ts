/**
 * The rows of 03 "Index tables", upserted from each operation's resulting
 * state. `head_operation_index` on a document's main row makes a redelivery
 * and a second instance harmless (02 "Processor instances").
 */
import { planOperations } from "../../document-models/plan/policy.js";
import { fullTextAvailable } from "./full-text.js";
import {
  deleteInitiativeRows,
  deleteProjectCycleRows,
  indexCycles,
  indexCycleStretch,
  indexInitiative,
  type CycleState,
  type InitiativeState,
} from "./planning.js";
import { deletePlanRows, indexPlan, openPlanComments } from "./plans.js";
import type { OperationWithContext } from "document-model";
import { sql, type Kysely } from "kysely";
import {
  activityFor,
  type IssueFields,
} from "../../packages/activity/src/index.js";
import {
  latestWorking,
  sessionsOf,
  type AgentSessionRow,
} from "../../packages/agent-sessions/src/index.js";
import { projectOperations } from "../../document-models/project/policy.js";
import type { RosterIds } from "../../document-models/shared/policy.js";
import { issueOperations } from "../../document-models/issue/policy.js";
import { workspaceOperations } from "../../document-models/workspace/policy.js";
import {
  DOCUMENT_TYPES,
  actionType,
  applied,
  authStateOf,
  globalStateOf,
  inputOf,
  operationTime,
  signedByBot,
  signerOf,
  type BotKeys,
  type Signer,
} from "../shared/index.js";
import { onTemplate } from "../shared/index.js";
import type { StoredDocument } from "../shared/index.js";
import { agentOfKey, syncAgents } from "./agents.js";
import type { DB } from "./schema.js";

export type IndexDb = Kysely<DB>;

/** What the index can't read from an operation: the drive that holds a document, and other documents. */
export type IndexResolver = {
  driveOf(documentId: string): Promise<string | undefined>;
  read(documentId: string): Promise<StoredDocument | undefined>;
};

export const NO_RESOLVER: IndexResolver = {
  driveOf: () => Promise.resolve(undefined),
  read: () => Promise.resolve(undefined),
};

type Actor = {
  address?: string | null;
  appKey?: string | null;
  label?: string | null;
  githubLogin?: string | null;
};

type WorkspaceGlobal = {
  name: string;
  slug: string;
  switchboard: { address?: string | null; appKey: string };
  formerSwitchboards?: {
    appKey: string;
    address?: string | null;
    replacedAt: string;
  }[];
  rosters: RosterIds;
  members?: {
    address: string;
    handle: string;
    displayName?: string | null;
    avatarUrl?: string | null;
    githubLogin?: string | null;
  }[];
  agents?: Parameters<typeof syncAgents>[3];
};

type ProjectGlobal = {
  workspaceId: string;
  key: string;
  name: string;
  restricted: boolean;
  archivedAt?: string | null;
  features: Record<string, boolean>;
  cycles?: CycleState[];
  statuses: {
    id: string;
    name: string;
    category: string;
    color: string;
    isDefault: boolean;
  }[];
  labels: {
    id: string;
    name: string;
    color: string;
    groupId?: string | null;
  }[];
};

export type IssueGlobal = {
  projectId: string;
  number: number | null;
  formerNumbers: { projectId: string; number: number; reason: string }[];
  source: string;
  title: string;
  description: string;
  descriptionRevision?: number;
  statusId: string;
  sortKey: string;
  priority: string;
  assignees: { address?: string | null; githubLogin?: string | null }[];
  agent?: { agentId: string; since: string; note?: string | null } | null;
  agents?: AgentSessionRow[] | null;
  labelIds: string[];
  estimate?: number | null;
  startDate?: string | null;
  dueDate?: string | null;
  cycleId?: string | null;
  initiativeId?: string | null;
  parentId?: string | null;
  relations: { id: string; kind: string; targetIssueId: string }[];
  links: { id: string; kind: string; key: string; state?: string | null }[];
  comments: {
    id: string;
    body: string;
    deletedAt?: string | null;
    redactedAt?: string | null;
  }[];
  attachments: { id: string; name: string }[];
  watchers: { address: string; subscribed: boolean }[];
  plans: { planId: string; deletedAt?: string | null }[];
  github?: {
    owner: string;
    name: string;
    number: number;
    state: string;
    conflict?: unknown;
  } | null;
  archivedAt?: string | null;
  createdAt: string;
  createdBy?: Actor | null;
};

/** Empty or partially loaded workspaces have no owner yet. */
function initialized(
  state: Partial<WorkspaceGlobal> | undefined,
): state is WorkspaceGlobal {
  return !!state?.switchboard?.appKey;
}

type WorkspaceRow = {
  id: string;
  drive_id: string;
  bot: BotKeys;
  botAddresses: string[];
  rosters: RosterIds;
};

const BOT_ONLY: Record<string, readonly string[]> = {
  [DOCUMENT_TYPES.issue]: issueOperations.bot,
  [DOCUMENT_TYPES.plan]: planOperations.bot,
  [DOCUMENT_TYPES.project]: projectOperations.bot,
  [DOCUMENT_TYPES.workspace]: workspaceOperations.bot,
};

const parseJson = <T>(value: unknown): T =>
  (typeof value === "string" ? JSON.parse(value) : value) as T;

/** Incoming Reactor records can arrive before a parent or its drive edge. */
export class IndexDependencyPending extends Error {}

export class Projection {
  private readonly db: IndexDb;
  private readonly resolver: IndexResolver;

  constructor(db: IndexDb, resolver: IndexResolver) {
    this.db = db;
    this.resolver = resolver;
  }

  async apply(entry: OperationWithContext): Promise<void> {
    if (entry.context.scope !== "global") return;
    if (!entry.context.resultingState) return;
    switch (entry.context.documentType) {
      case DOCUMENT_TYPES.workspace:
        return this.workspace(entry);
      case DOCUMENT_TYPES.project:
        return this.project(entry);
      case DOCUMENT_TYPES.issue:
        return this.issue(entry);
      case DOCUMENT_TYPES.plan:
        return this.plan(entry);
      case DOCUMENT_TYPES.initiative:
        return this.initiative(entry);
    }
  }

  private async linkedDrive(id: string) {
    const driveId = await this.resolver.driveOf(id);
    if (!driveId)
      throw new IndexDependencyPending(`The drive of ${id} isn't known yet.`);
    return driveId;
  }

  // ---- Workspaces ----

  private async workspace(entry: OperationWithContext): Promise<void> {
    const id = entry.context.documentId;
    const head = await this.db
      .selectFrom("workspaces")
      .select("head_operation_index")
      .where("id", "=", id)
      .executeTakeFirst();
    if (head && entry.operation.index <= head.head_operation_index) return;
    const state = globalStateOf<WorkspaceGlobal>(entry);
    if (!initialized(state)) return;
    const known = await this.workspaceRow(id);
    if (known && (await this.forged(entry, known, known.drive_id))) return;
    const row = await this.upsertWorkspace(id, state, entry.operation.index);
    if (!row) return;
    await syncAgents(this.db, id, row.drive_id, state.agents ?? []);
    await this.change(row.drive_id, "member", id, null);
  }

  private async upsertWorkspace(
    id: string,
    state: WorkspaceGlobal,
    head: number,
  ): Promise<WorkspaceRow | undefined> {
    const driveId = await this.linkedDrive(id);
    const former = state.formerSwitchboards ?? [];
    const botAddresses = [
      state.switchboard.address,
      ...former.map((f) => f.address),
    ].filter((address): address is string => !!address);
    const values = {
      id,
      drive_id: driveId,
      slug: state.slug,
      name: state.name,
      bot_app_key: state.switchboard.appKey,
      former_bot_keys: JSON.stringify(
        former.map(({ appKey, replacedAt }) => ({ appKey, replacedAt })),
      ),
      bot_addresses: JSON.stringify(botAddresses),
      rosters: JSON.stringify(state.rosters),
      head_operation_index: head,
    };
    // A project resolving its workspace writes a provisional (-1) snapshot.
    // Commit the roster with its head, never over a newer workspace.
    const saved = await this.db.transaction().execute(async (tx) => {
      const applied = await tx
        .insertInto("workspaces")
        .values(values)
        .onConflict((oc) =>
          oc
            .column("id")
            .doUpdateSet(values)
            .where("workspaces.head_operation_index", "<", head),
        )
        .returning("id")
        .executeTakeFirst();
      if (!applied) return false;
      await tx.deleteFrom("members").where("workspace_id", "=", id).execute();
      for (const member of state.members ?? [])
        await tx
          .insertInto("members")
          .values({
            workspace_id: id,
            address: member.address.toLowerCase(),
            drive_id: driveId,
            handle: member.handle,
            display_name: member.displayName ?? null,
            avatar_url: member.avatarUrl ?? null,
            github_login: member.githubLogin ?? null,
          })
          .onConflict((oc) =>
            oc.columns(["workspace_id", "address"]).doNothing(),
          )
          .execute();
      return true;
    });
    if (!saved) return undefined;
    return {
      id,
      drive_id: driveId,
      bot: { current: state.switchboard.appKey, former },
      botAddresses,
      rosters: state.rosters,
    };
  }

  private async indexedWorkspace(
    id: string,
  ): Promise<WorkspaceRow | undefined> {
    const row = await this.db
      .selectFrom("workspaces")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (row)
      return {
        id,
        drive_id: row.drive_id,
        bot: {
          current: row.bot_app_key,
          former: parseJson<BotKeys["former"]>(row.former_bot_keys),
        },
        botAddresses: parseJson<string[]>(row.bot_addresses),
        rosters: parseJson<RosterIds>(row.rosters),
      };
    return undefined;
  }

  private async workspaceRow(id: string): Promise<WorkspaceRow | undefined> {
    const existing = await this.indexedWorkspace(id);
    if (existing) return existing;
    const document = await this.resolver.read(id);
    const state = document?.state.global as WorkspaceGlobal | undefined;
    if (!initialized(state)) return undefined;
    const saved = await this.upsertWorkspace(id, state, -1);
    return saved ?? this.indexedWorkspace(id);
  }

  // ---- Quarantine and forged operations ----

  /**
   * 04 "Building and adopting a policy": a document whose policy isn't its
   * type's template is quarantined and has no other row. Returns true when
   * the document may be indexed.
   */
  private async admit(
    entry: OperationWithContext,
    workspace: WorkspaceRow,
    driveId: string,
  ): Promise<boolean> {
    const auth = authStateOf(entry);
    const { documentId, documentType } = entry.context;
    if (auth === undefined) return true;
    if (
      onTemplate(documentType, auth, workspace.rosters, workspace.botAddresses)
    ) {
      await this.db
        .deleteFrom("document_flags")
        .where("document_id", "=", documentId)
        .where("reason", "=", "OFF_TEMPLATE")
        .execute();
      return true;
    }
    const signer = signerOf(entry);
    await this.flag(entry, "OFF_TEMPLATE", driveId, signer);
    await this.deleteRows(documentId, documentType);
    return false;
  }

  /**
   * 14 §4: a bot-only operation its bot didn't sign changes no row; the
   * document is marked instead. Returns true for such an operation.
   */
  private async forged(
    entry: OperationWithContext,
    workspace: WorkspaceRow,
    driveId: string,
  ): Promise<boolean> {
    if (!applied(entry)) return false;
    const botOnly = BOT_ONLY[entry.context.documentType] ?? [];
    if (!botOnly.includes(actionType(entry))) return false;
    const signer = signerOf(entry);
    if (signedByBot(signer, workspace.bot, operationTime(entry))) return false;
    await this.flag(entry, "FORGED_OPERATION", driveId, signer);
    return true;
  }

  private async flag(
    entry: OperationWithContext,
    reason: "OFF_TEMPLATE" | "FORGED_OPERATION",
    driveId: string,
    signer: Signer,
  ): Promise<void> {
    await this.db
      .insertInto("document_flags")
      .values({
        document_id: entry.context.documentId,
        reason,
        drive_id: driveId,
        document_type: entry.context.documentType,
        operation_id: entry.operation.id,
        signer_address: signer.address,
        signer_app_key: signer.appKey,
        at: operationTime(entry),
      })
      .onConflict((oc) => oc.columns(["document_id", "reason"]).doNothing())
      .execute();
  }

  // ---- Projects ----

  private async project(entry: OperationWithContext): Promise<void> {
    const id = entry.context.documentId;
    const head = await this.db
      .selectFrom("projects")
      .select("head_operation_index")
      .where("id", "=", id)
      .executeTakeFirst();
    if (head && entry.operation.index <= head.head_operation_index) return;
    const state = globalStateOf<ProjectGlobal>(entry);
    if (!state?.workspaceId) return;
    const workspace = await this.workspaceRow(state.workspaceId);
    if (!workspace)
      throw new IndexDependencyPending(
        `The workspace ${state.workspaceId} isn't indexed yet.`,
      );
    const driveId = state.restricted
      ? await this.linkedDrive(id)
      : workspace.drive_id;
    if (!(await this.admit(entry, workspace, driveId))) return;
    if (await this.forged(entry, workspace, driveId)) return;
    if (!(await this.upsertProject(id, state, driveId, entry.operation.index)))
      return;
    await indexCycles(this.db, id, driveId, state.cycles ?? [], (...change) =>
      this.change(...change),
    );
    await this.change(driveId, "project", id, id);
  }

  private async upsertProject(
    id: string,
    state: ProjectGlobal,
    driveId: string,
    head: number,
  ): Promise<boolean> {
    const values = {
      id,
      drive_id: driveId,
      workspace_id: state.workspaceId,
      key: state.key,
      name: state.name,
      restricted: state.restricted,
      archived_at: state.archivedAt ?? null,
      features: JSON.stringify(state.features),
      head_operation_index: head,
    };
    // A first issue can resolve the project before its own operation is
    // indexed. Serialize those competing snapshots on the project row and
    // replace its dependent rows in the same transaction. A fallback (-1)
    // must never rewind a committed project head.
    return this.db.transaction().execute(async (tx) => {
      const applied = await tx
        .insertInto("projects")
        .values(values)
        .onConflict((oc) =>
          oc
            .column("id")
            .doUpdateSet(values)
            .where("projects.head_operation_index", "<", head),
        )
        .returning("id")
        .executeTakeFirst();
      if (!applied) return false;
      await tx.deleteFrom("statuses").where("project_id", "=", id).execute();
      if (state.statuses.length > 0)
        await tx
          .insertInto("statuses")
          .values(
            state.statuses.map((status, position) => ({
              project_id: id,
              id: status.id,
              drive_id: driveId,
              name: status.name,
              category: status.category,
              position,
              color: status.color,
              is_default: status.isDefault,
            })),
          )
          .execute();
      await tx.deleteFrom("labels").where("project_id", "=", id).execute();
      if (state.labels.length > 0)
        await tx
          .insertInto("labels")
          .values(
            state.labels.map((label) => ({
              project_id: id,
              id: label.id,
              drive_id: driveId,
              name: label.name,
              color: label.color,
              group_id: label.groupId ?? null,
            })),
          )
          .execute();
      // A status that changed category, and a key that changed, show on the
      // project's issues at once.
      await tx
        .updateTable("issues")
        .from("statuses")
        .set((eb) => ({ status_category: eb.ref("statuses.category") }))
        .whereRef("statuses.project_id", "=", "issues.project_id")
        .whereRef("statuses.id", "=", "issues.status_id")
        .where("issues.project_id", "=", id)
        .execute();
      await tx
        .updateTable("issues")
        .set({ key: sql<string>`${state.key} || '-' || number` })
        .where("project_id", "=", id)
        .where("number", "is not", null)
        .execute();
      return true;
    });
  }

  private async projectRow(id: string) {
    const row = await this.db
      .selectFrom("projects")
      .select(["id", "drive_id", "workspace_id", "key"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (row) return row;
    const document = await this.resolver.read(id);
    const state = document?.state.global as ProjectGlobal | undefined;
    if (!state?.workspaceId) return undefined;
    const workspace = await this.workspaceRow(state.workspaceId);
    if (!workspace) return undefined;
    const driveId = state.restricted
      ? await this.linkedDrive(id)
      : workspace.drive_id;
    await this.upsertProject(id, state, driveId, -1);
    return this.db
      .selectFrom("projects")
      .select(["id", "drive_id", "workspace_id", "key"])
      .where("id", "=", id)
      .executeTakeFirst();
  }

  // ---- Issues ----

  private async issue(entry: OperationWithContext): Promise<void> {
    const id = entry.context.documentId;
    const before = await this.db
      .selectFrom("issues")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (before && entry.operation.index <= before.head_operation_index) return;
    const state = globalStateOf<IssueGlobal>(entry);
    if (!state?.projectId) return;
    const project = await this.projectRow(state.projectId);
    if (!project)
      throw new IndexDependencyPending(
        `The project ${state.projectId} isn't indexed yet.`,
      );
    const workspace = await this.workspaceRow(project.workspace_id);
    if (!workspace)
      throw new IndexDependencyPending(
        `The workspace ${project.workspace_id} isn't indexed yet.`,
      );
    const driveId = project.drive_id;
    if (!(await this.admit(entry, workspace, driveId))) return;
    if (await this.forged(entry, workspace, driveId)) return;

    const at = operationTime(entry);
    const signer = signerOf(entry);
    const type = actionType(entry);
    const status = await this.db
      .selectFrom("statuses")
      .select("category")
      .where("project_id", "=", state.projectId)
      .where("id", "=", state.statusId)
      .executeTakeFirst();
    const category = status?.category ?? "BACKLOG";

    const after = fieldsOf(state);
    const previous: IssueFields | null = before
      ? {
          projectId: before.project_id,
          number: before.number,
          title: before.title,
          statusId: before.status_id,
          priority: before.priority,
          estimate: before.estimate,
          startDate: before.start_date,
          dueDate: before.due_date,
          cycleId: before.cycle_id,
          initiativeId: before.initiative_id,
          parentId: before.parent_id,
          links: await this.db
            .selectFrom("issue_links")
            .select(["key", "kind", "state"])
            .where("issue_id", "=", id)
            .execute(),
          agents: storedSessions(before.agent_sessions),
        }
      : null;
    const isBot = signedByBot(signer, workspace.bot, at);
    const agentId = isBot
      ? undefined
      : await agentOfKey(this.db, workspace.id, signer.appKey);
    const input = inputOf<Record<string, unknown>>(entry);
    const activity = applied(entry)
      ? activityFor(
          {
            type,
            input,
            signerAddress: signer.address,
            // 05: the activity reads `reason` only from the bot.
            reason:
              isBot && typeof input.reason === "string" ? input.reason : null,
          },
          previous,
          after,
        )
      : null;
    if (activity && typeof activity.summary.excerpt === "string") {
      const redacted = state.comments.some(
        (comment) => comment.id === activity.summary.id && comment.redactedAt,
      );
      if (redacted) delete activity.summary.excerpt;
    }
    const creator = creatorOf(state, type, signer, isBot, at);
    if (agentId && type === "INIT_ISSUE") creator.created_by_kind = "AGENT";
    const key = state.number !== null ? `${project.key}-${state.number}` : null;
    const agent = latestWorking(state, at);
    const values = {
      id,
      drive_id: driveId,
      project_id: state.projectId,
      number: state.number,
      key,
      title: state.title,
      status_id: state.statusId,
      status_category: category,
      priority: state.priority,
      sort_key: state.sortKey,
      estimate: state.estimate ?? null,
      start_date: state.startDate ?? null,
      due_date: state.dueDate ?? null,
      cycle_id: state.cycleId ?? null,
      initiative_id: state.initiativeId ?? null,
      parent_id: state.parentId ?? null,
      source: state.source,
      github_repo: state.github
        ? `${state.github.owner}/${state.github.name}`.toLowerCase()
        : null,
      github_number: state.github?.number ?? null,
      github_state: state.github?.state ?? null,
      has_conflict: !!state.github?.conflict,
      // The session working at the operation with the latest update stands
      // for the issue's agent; readers stop counting it 30 minutes after
      // its last report, so one that crashed earlier can't hide a live one.
      agent_id: agent?.agentId ?? null,
      agent_updated_at: agent?.updatedAt ?? null,
      agent_sessions: JSON.stringify(sessionsOf(state)),
      archived_at: state.archivedAt ?? null,
      updated_at: activity || !before ? at : before.updated_at,
      comment_count: state.comments.filter((comment) => !comment.deletedAt)
        .length,
      plan_count: state.plans.filter((plan) => !plan.deletedAt).length,
      open_plan_comment_count: await openPlanComments(this.db, id),
      head_operation_index: entry.operation.index,
    };
    await this.db
      .insertInto("issues")
      .values({ ...values, ...creator })
      .onConflict((oc) => oc.column("id").doUpdateSet(values))
      .execute();
    await this.indexSearch(id, state, key);
    await this.replaceChildren(id, driveId, state);
    await this.indexKeys(id, driveId, state, type, at);
    await this.indexStatusHistory(id, driveId, state.statusId, category, at);
    await indexCycleStretch(this.db, id, driveId, state.cycleId ?? null, at);
    if (activity) {
      const kind = isBot
        ? (creatorKind(state, type) ?? "BOT")
        : agentId
          ? "AGENT"
          : "HUMAN";
      await this.db
        .insertInto("activity")
        .values({
          id: entry.operation.id,
          drive_id: driveId,
          issue_id: id,
          plan_id:
            activity.type === "plan_deleted" && typeof input.planId === "string"
              ? input.planId
              : null,
          operation_id: entry.operation.id,
          type: activity.type,
          actor_kind: kind,
          actor_address: signer.address,
          agent_id: agentId ?? null,
          agent_call_id: null,
          actor_label: isBot
            ? null
            : (inputOf<{ actorLabel?: string }>(entry).actorLabel ?? null),
          at,
          summary: JSON.stringify(activity.summary),
        })
        .onConflict((oc) => oc.column("id").doNothing())
        .execute();
    }
    if (type === "REDACT_COMMENT" && applied(entry))
      await this.db
        .updateTable("activity")
        .set({ summary: sql`summary - 'excerpt'` })
        .where("issue_id", "=", id)
        .where(
          sql<string>`summary ->> 'id'`,
          "=",
          typeof input.id === "string" ? input.id : "",
        )
        .execute();
    await this.change(driveId, "issue", id, state.projectId);
  }

  private async indexSearch(
    id: string,
    state: IssueGlobal,
    key: string | null,
  ): Promise<void> {
    if (!fullTextAvailable()) return;
    const labelNames = state.labelIds.length
      ? (
          await this.db
            .selectFrom("labels")
            .select("name")
            .where("project_id", "=", state.projectId)
            .where("id", "in", state.labelIds)
            .execute()
        )
          .map((label) => label.name)
          .join(" ")
      : "";
    const comments = state.comments
      .filter((comment) => !comment.deletedAt)
      .map((comment) => comment.body)
      .join("\n");
    const keyTitle = `${key ?? ""} ${state.title}`;
    await this.db
      .updateTable("issues")
      .set({
        search: sql`setweight(to_tsvector('simple', ${keyTitle}), 'A') ||
          setweight(to_tsvector('simple', ${labelNames}), 'B') ||
          setweight(to_tsvector('simple', ${state.description}), 'C') ||
          setweight(to_tsvector('simple', ${comments}), 'D')`,
      })
      .where("id", "=", id)
      .execute();
  }

  private async replaceChildren(
    id: string,
    driveId: string,
    state: IssueGlobal,
  ): Promise<void> {
    const comments = state.comments
      .filter((comment) => !comment.deletedAt)
      .map((comment) => comment.body)
      .join("\n");
    const search = {
      issue_id: id,
      drive_id: driveId,
      title: state.title,
      description: state.description,
      comment_text: comments,
    };
    await this.db
      .insertInto("issue_search_text")
      .values(search)
      .onConflict((oc) => oc.column("issue_id").doUpdateSet(search))
      .execute();

    for (const table of [
      "issue_assignees",
      "issue_labels",
      "issue_relations",
      "issue_links",
      "issue_watchers",
    ] as const)
      await this.db.deleteFrom(table).where("issue_id", "=", id).execute();
    if (state.assignees.length)
      await this.db
        .insertInto("issue_assignees")
        .values(
          state.assignees.map((assignee, position) => ({
            issue_id: id,
            position,
            drive_id: driveId,
            address: assignee.address?.toLowerCase() ?? null,
            github_login: assignee.githubLogin ?? null,
          })),
        )
        .execute();
    const labelIds = [...new Set(state.labelIds)];
    if (labelIds.length)
      await this.db
        .insertInto("issue_labels")
        .values(
          labelIds.map((labelId) => ({
            issue_id: id,
            label_id: labelId,
            drive_id: driveId,
          })),
        )
        .execute();
    const relations = state.relations.filter((r) => r.targetIssueId !== id);
    if (relations.length)
      await this.db
        .insertInto("issue_relations")
        .values(
          relations.map((relation) => ({
            issue_id: id,
            id: relation.id,
            drive_id: driveId,
            kind: relation.kind,
            target_issue_id: relation.targetIssueId,
          })),
        )
        .onConflict((oc) => oc.columns(["issue_id", "id"]).doNothing())
        .execute();
    if (state.links.length)
      await this.db
        .insertInto("issue_links")
        .values(
          state.links.map((link) => ({
            issue_id: id,
            kind: link.kind,
            key: link.key,
            drive_id: driveId,
            state: link.state ?? null,
          })),
        )
        .onConflict((oc) => oc.columns(["issue_id", "kind", "key"]).doNothing())
        .execute();
    if (state.watchers.length)
      await this.db
        .insertInto("issue_watchers")
        .values(
          state.watchers.map((watcher) => ({
            issue_id: id,
            address: watcher.address.toLowerCase(),
            drive_id: driveId,
            subscribed: watcher.subscribed,
          })),
        )
        .onConflict((oc) => oc.columns(["issue_id", "address"]).doNothing())
        .execute();
  }

  /**
   * One `ACTIVE` row for the issue's number and one `MOVED_OUT` row per
   * former number. `assigned_at` is the time of the operation that gave the
   * number; a row keeps it once written.
   */
  private async indexKeys(
    id: string,
    driveId: string,
    state: IssueGlobal,
    type: string,
    at: Date,
  ): Promise<void> {
    const wanted = [
      ...(state.number !== null
        ? [
            {
              projectId: state.projectId,
              number: state.number,
              state: "ACTIVE",
            },
          ]
        : []),
      ...state.formerNumbers.map((former) => ({
        projectId: former.projectId,
        number: former.number,
        state: "MOVED_OUT",
      })),
    ];
    const existing = await this.db
      .selectFrom("issue_keys")
      .selectAll()
      .where("issue_id", "=", id)
      .execute();
    for (const row of existing) {
      const keep = wanted.some(
        (w) => w.projectId === row.project_id && w.number === row.number,
      );
      if (!keep && row.state !== "DELETED")
        await this.db
          .deleteFrom("issue_keys")
          .where("issue_id", "=", id)
          .where("project_id", "=", row.project_id)
          .where("number", "=", row.number)
          .execute();
    }
    const givesNumber = type === "ASSIGN_NUMBER" || type === "RENUMBER";
    for (const key of wanted)
      await this.db
        .insertInto("issue_keys")
        .values({
          project_id: key.projectId,
          number: key.number,
          issue_id: id,
          drive_id: driveId,
          state: key.state,
          assigned_at: at,
        })
        .onConflict((oc) =>
          oc.columns(["issue_id", "project_id", "number"]).doUpdateSet({
            state: key.state,
            drive_id: driveId,
            ...(givesNumber && key.state === "ACTIVE"
              ? { assigned_at: at }
              : {}),
          }),
        )
        .execute();
  }

  private async indexStatusHistory(
    id: string,
    driveId: string,
    statusId: string,
    category: string,
    at: Date,
  ): Promise<void> {
    const open = await this.db
      .selectFrom("status_history")
      .select(["status_id", "entered_at"])
      .where("issue_id", "=", id)
      .where("left_at", "is", null)
      .executeTakeFirst();
    if (open?.status_id === statusId) return;
    if (open)
      await this.db
        .updateTable("status_history")
        .set({ left_at: at })
        .where("issue_id", "=", id)
        .where("left_at", "is", null)
        .execute();
    await this.db
      .insertInto("status_history")
      .values({
        issue_id: id,
        drive_id: driveId,
        status_id: statusId,
        category,
        entered_at: at,
        left_at: null,
      })
      .execute();
  }

  private async change(
    driveId: string,
    kind: string,
    entityId: string,
    projectId: string | null,
  ): Promise<void> {
    // The feed is for live refresh, so a change is stamped when it is indexed.
    await this.db
      .insertInto("index_changes")
      .values({
        drive_id: driveId,
        kind,
        entity_id: entityId,
        project_id: projectId,
        at: new Date(),
      })
      .execute();
  }

  // ---- Plans ----

  private async plan(entry: OperationWithContext): Promise<void> {
    const state = globalStateOf<{ issueId?: string }>(entry);
    if (!state?.issueId) return;
    const issueId = state.issueId;
    const issue = async () =>
      (await this.resolver.read(issueId))?.state.global as
        | { projectId?: string; attachments?: { id: string; ref: string }[] }
        | undefined;
    const projectId =
      (
        await this.db
          .selectFrom("issues")
          .select("project_id")
          .where("id", "=", issueId)
          .executeTakeFirst()
      )?.project_id ?? (await issue())?.projectId;
    if (!projectId)
      throw new IndexDependencyPending(
        `The issue ${issueId} of this plan isn't indexed yet.`,
      );
    const project = await this.projectRow(projectId);
    if (!project)
      throw new IndexDependencyPending(
        `The project ${projectId} isn't indexed yet.`,
      );
    const workspace = await this.workspaceRow(project.workspace_id);
    if (!workspace)
      throw new IndexDependencyPending(
        `The workspace ${project.workspace_id} isn't indexed yet.`,
      );
    const driveId = project.drive_id;
    if (!(await this.admit(entry, workspace, driveId))) return;
    if (await this.forged(entry, workspace, driveId)) return;
    await indexPlan(this.db, entry, {
      driveId,
      bot: workspace.bot,
      attachmentIds: async (refs) => {
        const wanted = new Set(refs);
        return ((await issue())?.attachments ?? [])
          .filter((attachment) => wanted.has(attachment.ref))
          .map((attachment) => attachment.id);
      },
      agentId: async (appKey) => {
        if (!appKey) return null;
        const agent = await this.db
          .selectFrom("agents")
          .select("agent_id")
          .where("app_key", "=", appKey)
          .where("workspace_id", "=", workspace.id)
          .executeTakeFirst();
        return agent?.agent_id ?? null;
      },
    });
    await this.change(driveId, "plan", entry.context.documentId, projectId);
  }

  // ---- Initiatives ----

  private async initiative(entry: OperationWithContext): Promise<void> {
    const id = entry.context.documentId;
    const head = await this.db
      .selectFrom("initiatives")
      .select("head_operation_index")
      .where("id", "=", id)
      .executeTakeFirst();
    if (head && entry.operation.index <= head.head_operation_index) return;
    const state = globalStateOf<InitiativeState>(entry);
    if (!state?.title) return;
    const driveId = await this.linkedDrive(id);
    const row = await this.db
      .selectFrom("workspaces")
      .select("id")
      .where("drive_id", "=", driveId)
      .executeTakeFirst();
    const workspace = row ? await this.workspaceRow(row.id) : undefined;
    if (!workspace)
      throw new IndexDependencyPending(
        `The workspace of the drive ${driveId} isn't indexed yet.`,
      );
    if (!(await this.admit(entry, workspace, driveId))) return;
    if (await this.forged(entry, workspace, driveId)) return;
    await indexInitiative(
      this.db,
      id,
      state,
      driveId,
      workspace.id,
      entry.operation.index,
    );
    await this.change(driveId, "initiative", id, null);
  }

  // ---- Deletion ----

  /**
   * `DELETE_DOCUMENT` and `PURGE_DOCUMENT`: every row of the document goes,
   * except its `issue_keys` rows, which become `DELETED`.
   */
  async deleteDocument(
    documentId: string,
    documentType: string,
  ): Promise<void> {
    const issue = await this.db
      .selectFrom("issues")
      .select(["drive_id", "project_id"])
      .where("id", "=", documentId)
      .executeTakeFirst();
    const plan = await this.db
      .selectFrom("plans")
      .select(["drive_id"])
      .where("id", "=", documentId)
      .executeTakeFirst();
    const initiative = await this.db
      .selectFrom("initiatives")
      .select(["drive_id"])
      .where("id", "=", documentId)
      .executeTakeFirst();
    await this.deleteRows(documentId, documentType);
    if (initiative)
      await this.change(initiative.drive_id, "initiative", documentId, null);
    else if (issue)
      await this.change(issue.drive_id, "issue", documentId, issue.project_id);
    else if (plan) await this.change(plan.drive_id, "plan", documentId, null);
  }

  private async deleteRows(
    documentId: string,
    documentType: string,
  ): Promise<void> {
    if (documentType === DOCUMENT_TYPES.issue) {
      for (const table of [
        "issue_assignees",
        "issue_labels",
        "issue_relations",
        "issue_links",
        "issue_watchers",
        "issue_search_text",
        "status_history",
        "issue_cycles",
        "activity",
      ] as const)
        await this.db
          .deleteFrom(table)
          .where("issue_id", "=", documentId)
          .execute();
      await this.db.deleteFrom("issues").where("id", "=", documentId).execute();
      await this.db
        .updateTable("issue_keys")
        .set({ state: "DELETED" })
        .where("issue_id", "=", documentId)
        .execute();
    } else if (documentType === DOCUMENT_TYPES.project) {
      await this.db
        .deleteFrom("statuses")
        .where("project_id", "=", documentId)
        .execute();
      await this.db
        .deleteFrom("labels")
        .where("project_id", "=", documentId)
        .execute();
      await deleteProjectCycleRows(this.db, documentId);
      await this.db
        .deleteFrom("projects")
        .where("id", "=", documentId)
        .execute();
    } else if (documentType === DOCUMENT_TYPES.initiative) {
      await deleteInitiativeRows(this.db, documentId);
    } else if (documentType === DOCUMENT_TYPES.plan) {
      await deletePlanRows(this.db, documentId);
    } else if (documentType === DOCUMENT_TYPES.workspace) {
      await this.db
        .deleteFrom("members")
        .where("workspace_id", "=", documentId)
        .execute();
      await this.db
        .deleteFrom("workspaces")
        .where("id", "=", documentId)
        .execute();
    }
  }
}

/** The sessions an index row kept, for the next operation's activity. */
function storedSessions(value: unknown): AgentSessionRow[] | undefined {
  if (value == null) return undefined;
  return (
    typeof value === "string" ? JSON.parse(value) : value
  ) as AgentSessionRow[];
}

function fieldsOf(state: IssueGlobal): IssueFields {
  return {
    projectId: state.projectId,
    number: state.number,
    title: state.title,
    statusId: state.statusId,
    priority: state.priority,
    estimate: state.estimate ?? null,
    startDate: state.startDate ?? null,
    dueDate: state.dueDate ?? null,
    cycleId: state.cycleId ?? null,
    initiativeId: state.initiativeId ?? null,
    parentId: state.parentId ?? null,
    links: state.links,
    attachments: state.attachments,
    descriptionRevision: state.descriptionRevision,
    labelIds: state.labelIds,
    assignees: state.assignees,
    agents: sessionsOf(state),
  };
}

/** GITHUB for the bot's import of a GitHub user's issue, else BOT. */
function creatorKind(state: IssueGlobal, type: string): string | undefined {
  return type === "INIT_ISSUE" && state.createdBy?.githubLogin
    ? "GITHUB"
    : undefined;
}

/**
 * 03 "Issue": `createdBy` and `createdAt` overrides count only when the bot
 * signed `INIT_ISSUE`; otherwise the signer and the operation's time do.
 */
function creatorOf(
  state: IssueGlobal,
  type: string,
  signer: Signer,
  isBot: boolean,
  at: Date,
) {
  if (type === "INIT_ISSUE" && isBot)
    return {
      created_by: state.createdBy?.address?.toLowerCase() ?? null,
      created_by_kind: creatorKind(state, type) ?? "BOT",
      created_at: state.createdAt || at.toISOString(),
    };
  if (type === "INIT_ISSUE")
    return {
      created_by: signer.address,
      created_by_kind: "HUMAN",
      created_at: at,
    };
  return {
    created_by: state.createdBy?.address?.toLowerCase() ?? null,
    created_by_kind: "HUMAN",
    created_at: state.createdAt || at.toISOString(),
  };
}
