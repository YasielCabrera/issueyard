/**
 * The M1 and M2 jobs of the automation processor (02 "Side effects"):
 * adopting the documents of the workspaces this Switchboard owns (04
 * "Building and adopting a policy"), the cleanup after a status, a label or
 * an issue is deleted (03 "Project"), clearing a parent that closes a loop
 * or makes a chain deeper than 8 levels (05 "Sub-issues"), and the daily
 * auto-archive (05 "Archive"). Each trigger is claimed by operation id, and
 * each adoption by document id and template version, so a redelivery and a
 * second drive's instance do nothing. Nothing escapes `onOperations`.
 */
import { generateKeyBetween } from "fractional-indexing";
import { deletedDocumentId } from "@powerhousedao/shared/processors";
import {
  removeGrant,
  setGrant,
  type Action,
  type OperationWithContext,
} from "document-model";
import type { Kysely } from "kysely";
import { Issue } from "../../document-models/issue/index.js";
import {
  holdsSessions,
  isSession,
  isStaleAt,
  sessionsOf,
  type AgentsState,
} from "../../packages/agent-sessions/src/index.js";
import { purgeNotifications } from "../notifier/index.js";
import { planningCleanup, type PlanningHost } from "./planning.js";
import {
  PrAutomation,
  type PrDB,
  type PrEventsTable,
  type PrProject,
} from "./pull-requests.js";
import {
  DOCUMENT_TYPES,
  actionType,
  adoptionGrants,
  applied,
  authStateOf,
  globalStateOf,
  inputOf,
  matchTemplate,
  messageOf,
  signerOf,
  systemClock,
  TEMPLATE_VERSIONS,
  workspaceMoving,
  type Clock,
  type TemplateVersions,
  type WorkspaceInfo,
} from "../shared/index.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The first auto-archive run after a start, so a Switchboard that was off catches up. */
export const FIRST_ARCHIVE_DELAY_MS = 60_000;

export interface AutomationDB {
  automation_claims: { claim: string; claimed_at: Date };
  /**
   * Each owned issue's parent as the bot last saw it, so the depth check
   * finds the children of an issue before the index has them.
   */
  automation_parents: { issue_id: string; parent_id: string | null };
  /** The template version the bot last brought each document to. */
  automation_adoptions: {
    document_id: string;
    version: number;
    adopted_at: Date;
  };
  automation_errors: { document_id: string; error: string; at: Date };
  /** Fired PR events (03, 08 "Automation"): once per issue, PR key and event. */
  automation_pr_events: PrEventsTable;
}

export type IndexLookups = {
  issuesInStatus(
    projectId: string,
    statusId: string,
  ): Promise<{ id: string; sort_key: string }[]>;
  issuesWithLabel(
    projectId: string,
    labelId: string,
  ): Promise<{ id: string }[]>;
  relationsTo(
    issueId: string,
  ): Promise<{ issue_id: string; id: string; project_id: string }[]>;
  childrenOf(issueId: string): Promise<{ id: string; project_id: string }[]>;
  /**
   * Unarchived issues in a COMPLETED or CANCELED status, with the later of
   * entering that status and their last RESTORE.
   */
  issuesInCycle(
    projectId: string,
    cycleId: string,
  ): Promise<{ id: string; project_id: string }[]>;
  issuesInInitiative(
    initiativeId: string,
  ): Promise<{ id: string; project_id: string }[]>;
  archiveCandidates(): Promise<
    { id: string; project_id: string; status_category: string; since: Date }[]
  >;
};

/** What the jobs read of a project's own document. */
export type ProjectSettings = {
  statuses: { id: string; category?: string }[];
  deletedStatuses: { id: string; reassignTo: string }[];
  autoArchive: { completedDays: number; canceledDays: number };
  agentStartedStatusId?: string | null;
};

/**
 * Reads of the documents themselves, which are ahead of the index: the
 * loop check walks parents a moment after another device's SET_PARENT
 * arrived, before the index may have it.
 */
export type Documents = {
  project(projectId: string): Promise<ProjectSettings | undefined>;
  parentOf(issueId: string): Promise<string | null | undefined>;
  /** The statuses and PR targets the PR moves read (08 "Automation"). */
  prProject?(projectId: string): Promise<PrProject | undefined>;
  /** The project a plan's issue belongs to. Optional so older fakes still type-check. */
  projectIdOfIssue?(issueId: string): Promise<string | undefined>;
  /** An issue's status, from its document. */
  statusOf?(issueId: string): Promise<string | undefined>;
  /** Whether the agent field held an agent just before the operation at `index`. */
  agentWasSet(issueId: string, index: number): Promise<boolean>;
  /** The issue's latest applied SET_PARENT, from its operations. */
  lastParentChange(
    issueId: string,
  ): Promise<
    { id: string; timestampUtcMs: string; parentId: string | null } | undefined
  >;
};

export type Workspaces = {
  hostKey: string | undefined;
  workspaceOfProject(projectId: string): Promise<string | undefined>;
  info(workspaceId: string): Promise<WorkspaceInfo | undefined>;
};

export type Dispatcher = {
  execute(
    documentId: string,
    branch: string,
    actions: Action[],
  ): Promise<unknown>;
};

/** Documents the bot adopts: an issue names its project, a project its workspace. */
const ADOPTED = new Set<string>([
  DOCUMENT_TYPES.issue,
  DOCUMENT_TYPES.plan,
  DOCUMENT_TYPES.project,
  DOCUMENT_TYPES.initiative,
  DOCUMENT_TYPES.dashboard,
]);

/** The operations that can leave an issue in a status its project deleted. */
const STATUS_SETTERS = new Set(["INIT_ISSUE", "SET_STATUS", "MOVE_TO_PROJECT"]);

/** A walk longer than any tree 05 allows (8 levels) is a loop or a bad chain. */
const MAX_WALK = 64;

/** 05 "Sub-issues": a chain from a root to its deepest descendant. */
export const MAX_LEVELS = 8;

/** The link operations the PR moves react to. */
const LINK_OPS = new Set(["ADD_LINK", "UPDATE_LINK_SNAPSHOT", "REMOVE_LINK"]);

/** github-sync's `enqueuePush`, set by its factory in this process. */
export type PushQueueHook = (
  issueId: string,
  options: { hold?: string[] },
) => Promise<void>;

/** The operations that can set an issue's parent. */
const PARENT_SETTERS = new Set(["INIT_ISSUE", "SET_PARENT", "MOVE_TO_PROJECT"]);

function timeOf(timestampUtcMs: string): number {
  return /^\d+$/.test(timestampUtcMs)
    ? Number(timestampUtcMs)
    : Date.parse(timestampUtcMs);
}

export class AutomationService {
  private readonly db: Kysely<AutomationDB>;
  private readonly dispatcher: Dispatcher;
  private readonly workspaces: Workspaces;
  private readonly index: IndexLookups;
  private readonly documents: Documents;
  private readonly clock: Clock;
  private readonly templates: TemplateVersions;
  private readonly currentVersion: number;
  private readonly pulls: PrAutomation;
  private readonly planning: PlanningHost;
  /** github-sync's push queue; unset where github-sync doesn't run. */
  pushQueue: PushQueueHook | undefined;

  constructor(
    db: Kysely<AutomationDB>,
    dispatcher: Dispatcher,
    workspaces: Workspaces,
    index: IndexLookups,
    documents: Documents,
    clock: Clock = systemClock,
    templates: TemplateVersions = TEMPLATE_VERSIONS,
  ) {
    this.db = db;
    this.dispatcher = dispatcher;
    this.workspaces = workspaces;
    this.index = index;
    this.documents = documents;
    this.clock = clock;
    this.templates = templates;
    this.currentVersion = Math.max(...templates.keys());
    this.pulls = new PrAutomation(db as unknown as Kysely<PrDB>, {
      clock,
      project: async (projectId) => this.documents.prProject?.(projectId),
      endOfColumn: async (projectId, statusId) => {
        const keys = (await this.index.issuesInStatus(projectId, statusId))
          .map((row) => row.sort_key)
          .sort();
        return generateKeyBetween(keys.at(-1) ?? null, null);
      },
      send: (issueId, actions) => this.send(issueId, actions),
      enqueuePush: async (issueId, options) =>
        this.pushQueue?.(issueId, options),
      signedByAgent: (entry) => this.signedByAgent(entry),
      noteHeldMove: (issueId, statusId) => this.noteHeldMove(issueId, statusId),
    });
    this.planning = {
      dispatcher,
      index,
      workspaces,
      clock,
      owned: (projectId) => this.owned(projectId),
      claim: (key) => this.claim(key),
      send: (documentId, actions) => this.send(documentId, actions),
    };
  }

  /** Whether a registered agent's key signed `entry`, revoked or not (D29). */
  private async signedByAgent(entry: OperationWithContext): Promise<boolean> {
    const appKey = signerOf(entry).appKey;
    const projectId = globalStateOf<{ projectId?: string }>(entry)?.projectId;
    if (!appKey || !projectId) return false;
    return !!(await this.owned(projectId))?.agentKeys.includes(appKey);
  }

  private heldMoveKey(issueId: string, statusId: string): string {
    return `held-move:${issueId}:${statusId}`;
  }

  /** Remembers that the bot's next move of the issue to the status holds its state. */
  private async noteHeldMove(issueId: string, statusId: string) {
    await this.claim(this.heldMoveKey(issueId, statusId));
  }

  /** Whether the bot's move of the issue to the status was a held one; forgets it. */
  private async tookHeldMove(issueId: string, statusId: string) {
    const result = await this.db
      .deleteFrom("automation_claims")
      .where("claim", "=", this.heldMoveKey(issueId, statusId))
      .executeTakeFirst();
    return result.numDeletedRows > 0n;
  }

  /** `suppressPr(issueId, key)`: github-sync found a skip word (08 "Automation"). */
  suppressPr(issueId: string, key: string): Promise<void> {
    return this.pulls.suppress(issueId, key);
  }

  async onOperations(entries: readonly OperationWithContext[]): Promise<void> {
    for (const entry of entries) {
      try {
        await this.handle(entry);
      } catch (error) {
        await this.fail(entry.context.documentId, error);
      }
    }
  }

  private async fail(documentId: string, error: unknown) {
    try {
      await this.db
        .insertInto("automation_errors")
        .values({
          document_id: documentId,
          error: messageOf(error),
          at: this.clock.now(),
        })
        .execute();
    } catch {
      // Nothing else holds the error when its table can't be written.
    }
  }

  private async claim(key: string): Promise<boolean> {
    const row = await this.db
      .insertInto("automation_claims")
      .values({ claim: key, claimed_at: this.clock.now() })
      .onConflict((oc) => oc.column("claim").doNothing())
      .returning("claim")
      .executeTakeFirst();
    return row !== undefined;
  }

  /** The workspace of a project when this Switchboard owns it. */
  private async owned(projectId: string): Promise<WorkspaceInfo | undefined> {
    const workspaceId = await this.workspaces.workspaceOfProject(projectId);
    if (workspaceId && workspaceMoving(workspaceId)) return undefined;
    const info = workspaceId
      ? await this.workspaces.info(workspaceId)
      : undefined;
    return info && info.bot.current === this.workspaces.hostKey
      ? info
      : undefined;
  }

  private async send(documentId: string, actions: Action[]) {
    if (actions.length === 0) return;
    try {
      await this.dispatcher.execute(documentId, "main", actions);
    } catch (error) {
      await this.fail(documentId, error);
    }
  }

  private async handle(entry: OperationWithContext): Promise<void> {
    const { documentType, documentId } = entry.context;
    await planningCleanup(this.planning, entry);
    const deleted = deletedDocumentId(entry);
    if (deleted !== undefined) {
      if (documentType === DOCUMENT_TYPES.issue)
        await this.issueDeleted(entry, deleted);
      return;
    }
    if (entry.context.scope !== "global" || !applied(entry)) return;
    if (ADOPTED.has(documentType)) await this.adopt(entry);
    if (documentType === DOCUMENT_TYPES.issue) {
      await this.issueChanged(entry);
      return;
    }
    if (documentType !== DOCUMENT_TYPES.project) return;
    const type = actionType(entry);
    const at = this.clock.now().toISOString();
    if (type === "DELETE_STATUS") {
      const input = inputOf<{ id: string; reassignTo: string }>(entry);
      if (
        !(await this.owned(documentId)) ||
        !(await this.claim(entry.operation.id))
      )
        return;
      for (const issue of await this.index.issuesInStatus(documentId, input.id))
        await this.send(issue.id, [
          Issue.actions.setStatus({
            statusId: input.reassignTo,
            sortKey: issue.sort_key,
            reason: "STATUS_DELETED",
            at,
          } as never),
        ]);
    } else if (type === "DELETE_LABEL") {
      const input = inputOf<{ id: string }>(entry);
      if (
        !(await this.owned(documentId)) ||
        !(await this.claim(entry.operation.id))
      )
        return;
      for (const issue of await this.index.issuesWithLabel(
        documentId,
        input.id,
      )) {
        await this.send(issue.id, [
          Issue.actions.removeLabel({ labelId: input.id, at }),
        ]);
        // Label removals push (08 "Labels"); bot operations queue nothing.
        await this.pushQueue?.(issue.id, {});
      }
    }
  }

  /**
   * An issue operation the jobs answer: a status the project deleted, which
   * an issue can still get from an offline change made before the delete
   * arrived (05 "Status settings"), and a parent that closes a loop or
   * makes a chain deeper than 8 levels.
   */
  private async issueChanged(entry: OperationWithContext) {
    const type = actionType(entry);
    if (LINK_OPS.has(type)) {
      const projectId = globalStateOf<{ projectId?: string }>(entry)?.projectId;
      if (
        projectId &&
        (await this.owned(projectId)) &&
        (await this.claim(`pr:${entry.operation.id}`))
      )
        await this.pulls.onLink(entry);
      return;
    }
    if (
      !STATUS_SETTERS.has(type) &&
      !PARENT_SETTERS.has(type) &&
      type !== "SET_AGENT"
    )
      return;
    const state = globalStateOf<
      {
        projectId?: string;
        statusId?: string;
        sortKey?: string;
        parentId?: string | null;
      } & AgentsState
    >(entry);
    if (!state?.projectId || !(await this.owned(state.projectId))) return;
    const issueId = entry.context.documentId;
    if (STATUS_SETTERS.has(type) && state.statusId)
      await this.reassignDeletedStatus(entry, state.projectId, {
        statusId: state.statusId,
        sortKey: state.sortKey ?? "",
      });
    if (type === "SET_STATUS" && state.statusId)
      await this.closeChildren(entry, state.projectId, state.statusId);
    if (PARENT_SETTERS.has(type) && state.parentId !== undefined)
      await this.recordParent(issueId, state.parentId);
    if (type === "SET_AGENT") await this.agentStarted(entry, state);
    if (type === "SET_PARENT" && state.parentId) {
      await this.breakLoop(issueId, state.parentId);
      await this.limitDepth(issueId, state.parentId);
    }
  }

  /**
   * `closeChildrenWhenParentCloses` (05 "Sub-issues"): a parent entering a
   * closed category moves each open child to that category's default
   * status, one level per step. When an agent's operation set the close
   * off, directly or through a held move, each child's state is held too
   * (08 "Agents and GitHub", D29).
   */
  private async closeChildren(
    entry: OperationWithContext,
    projectId: string,
    statusId: string,
  ) {
    const issueId = entry.context.documentId;
    const heldMove =
      signerOf(entry).appKey === this.workspaces.hostKey &&
      (await this.tookHeldMove(issueId, statusId));
    const project = await this.documents.prProject?.(projectId);
    const closed = (category: string | undefined) =>
      category === "COMPLETED" || category === "CANCELED";
    const status = project?.statuses.find((item) => item.id === statusId);
    if (
      !project?.closeChildrenWhenParentCloses ||
      !status ||
      !closed(status.category)
    )
      return;
    if (!(await this.claim(`close-children:${entry.operation.id}`))) return;
    const held = heldMove || (await this.signedByAgent(entry));
    const target =
      project.statuses.find(
        (item) => item.category === status.category && item.isDefault,
      ) ?? status;
    for (const child of await this.index.childrenOf(issueId)) {
      const current = await this.documents.statusOf?.(child.id);
      const category = project.statuses.find(
        (item) => item.id === current,
      )?.category;
      if (!current || closed(category)) continue;
      const keys = (await this.index.issuesInStatus(projectId, target.id))
        .map((row) => row.sort_key)
        .sort();
      if (held) await this.noteHeldMove(child.id, target.id);
      await this.send(child.id, [
        Issue.actions.setStatus({
          statusId: target.id,
          sortKey: generateKeyBetween(keys.at(-1) ?? null, null),
          reason: "PARENT_CLOSED",
          at: this.clock.now().toISOString(),
        }),
      ]);
      await this.pushQueue?.(child.id, { hold: held ? ["state"] : [] });
    }
  }

  /**
   * The first agent session that starts working on an issue with none
   * working moves a BACKLOG or UNSTARTED issue to the project's
   * agent-started status (05 "Agent sessions", P20): forward only, once per
   * such start, claimed by the `SET_AGENT` operation.
   */
  private async agentStarted(
    entry: OperationWithContext,
    state: { projectId?: string; statusId?: string } & AgentsState,
  ) {
    if (!applied(entry) || !state.projectId || !state.statusId) return;
    const issueId = entry.context.documentId;
    if (holdsSessions(state)) {
      if (!startedFirstSession(state, inputOf<SetAgentInput>(entry))) return;
    } else if (await this.documents.agentWasSet(issueId, entry.operation.index))
      return;
    const project = await this.documents.project(state.projectId);
    const target = project?.agentStartedStatusId;
    if (!project || !target || target === state.statusId) return;
    const category = project.statuses.find(
      (status) => status.id === state.statusId,
    )?.category;
    if (category !== "BACKLOG" && category !== "UNSTARTED") return;
    if (!project.statuses.some((status) => status.id === target)) return;
    if (!(await this.claim(`agent-started:${entry.operation.id}`))) return;
    const first = (await this.index.issuesInStatus(state.projectId, target))
      .map((row) => row.sort_key)
      .sort()[0];
    await this.send(issueId, [
      Issue.actions.setStatus({
        statusId: target,
        sortKey: generateKeyBetween(null, first ?? null),
        reason: "AGENT_STARTED",
        at: this.clock.now().toISOString(),
      }),
    ]);
  }

  private async recordParent(issueId: string, parentId: string | null) {
    await this.db
      .insertInto("automation_parents")
      .values({ issue_id: issueId, parent_id: parentId })
      .onConflict((oc) =>
        oc.column("issue_id").doUpdateSet({ parent_id: parentId }),
      )
      .execute();
  }

  private async reassignDeletedStatus(
    entry: OperationWithContext,
    projectId: string,
    issue: { statusId: string; sortKey: string },
  ) {
    const project = await this.documents.project(projectId);
    if (!project || project.statuses.some((s) => s.id === issue.statusId))
      return;
    const replacement = project.deletedStatuses.find(
      (deleted) => deleted.id === issue.statusId,
    )?.reassignTo;
    if (!replacement || !(await this.claim(`restatus:${entry.operation.id}`)))
      return;
    await this.send(entry.context.documentId, [
      Issue.actions.setStatus({
        statusId: replacement,
        sortKey: issue.sortKey,
        reason: "STATUS_DELETED",
        at: this.clock.now().toISOString(),
      } as never),
    ]);
  }

  /**
   * 05 "Sub-issues": two offline SET_PARENT operations can close a loop
   * that neither device could see. Walks up from the issue; when the walk
   * returns to it, the loop member whose latest SET_PARENT is the later one
   * loses its parent, with reason LOOP. Both operations of the loop reach
   * this check, and the claim on the chosen operation makes one dispatch.
   */
  private async breakLoop(issueId: string, parentId: string) {
    const members = [issueId];
    let current: string | null | undefined = parentId;
    while (current && current !== issueId) {
      // A loop further up that this issue isn't part of is its own
      // operations' to break.
      if (members.includes(current) || members.length > MAX_WALK) return;
      members.push(current);
      current = await this.documents.parentOf(current);
    }
    if (current !== issueId) return;
    let latest: { issueId: string; id: string; at: number } | undefined;
    for (const [index, member] of members.entries()) {
      const change = await this.documents.lastParentChange(member);
      if (!change) continue;
      // The documents trail their operations: a member moved since is the
      // check of the operation that moved it.
      if (change.parentId !== members[(index + 1) % members.length]) return;
      const at = timeOf(change.timestampUtcMs);
      if (
        !latest ||
        at > latest.at ||
        (at === latest.at && member > latest.issueId)
      )
        latest = { issueId: member, id: change.id, at };
    }
    const loser = latest ?? { issueId, id: "self" };
    if (!(await this.claim(`loop:${loser.issueId}:${loser.id}`))) return;
    await this.send(loser.issueId, [
      Issue.actions.setParent({
        parentId: null,
        reason: "LOOP",
        at: this.clock.now().toISOString(),
      } as never),
    ]);
  }

  /**
   * 05 "Sub-issues": two offline SET_PARENT operations can make a chain
   * deeper than 8 levels, each within the limit on its own device. Walks up
   * from the issue through the documents and down through its deepest
   * descendants; when the chain through it is too deep, the chain member
   * whose latest SET_PARENT is the later one loses its parent, with reason
   * DEPTH. Both operations reach this check, and either one may arrive
   * second: the claim on the chosen operation makes one dispatch.
   */
  private async limitDepth(issueId: string, parentId: string) {
    const above: string[] = [];
    let current: string | null | undefined = parentId;
    while (current) {
      // A loop is breakLoop's to clear.
      if (current === issueId || above.includes(current)) return;
      if (above.length > MAX_WALK) return;
      above.push(current);
      current = await this.documents.parentOf(current);
    }
    const below = await this.deepestBelow(
      issueId,
      new Set([issueId, ...above]),
    );
    const chain = [...above.reverse(), issueId, ...below];
    if (chain.length <= MAX_LEVELS) return;
    // The root has no parent to clear.
    let latest: { issueId: string; id: string; at: number } | undefined;
    for (const [index, member] of chain.entries()) {
      if (index === 0) continue;
      const change = await this.documents.lastParentChange(member);
      if (!change) continue;
      // As in breakLoop: a member moved since is its own operation's check.
      if (change.parentId !== chain[index - 1]) return;
      const at = timeOf(change.timestampUtcMs);
      if (
        !latest ||
        at > latest.at ||
        (at === latest.at && member > latest.issueId)
      )
        latest = { issueId: member, id: change.id, at };
    }
    if (!latest) return;
    if (!(await this.claim(`depth:${latest.issueId}:${latest.id}`))) return;
    await this.send(latest.issueId, [
      Issue.actions.setParent({
        parentId: null,
        reason: "DEPTH",
        at: this.clock.now().toISOString(),
      } as never),
    ]);
  }

  /**
   * The longest chain of descendants under an issue, top first. Children
   * come from the index and from the parents the bot recorded itself, and
   * each counts only while its own document still names this parent.
   */
  private async deepestBelow(
    issueId: string,
    seen: Set<string>,
  ): Promise<string[]> {
    if (seen.size > MAX_WALK) return [];
    const recorded = await this.db
      .selectFrom("automation_parents")
      .select("issue_id")
      .where("parent_id", "=", issueId)
      .execute();
    const indexed = await this.index.childrenOf(issueId);
    const candidates = new Set([
      ...recorded.map((row) => row.issue_id),
      ...indexed.map((row) => row.id),
    ]);
    let deepest: string[] = [];
    for (const child of [...candidates].sort()) {
      if (seen.has(child)) continue;
      if ((await this.documents.parentOf(child)) !== issueId) continue;
      const chain = [
        child,
        ...(await this.deepestBelow(child, new Set([...seen, child]))),
      ];
      if (chain.length > deepest.length) deepest = chain;
    }
    return deepest;
  }

  /**
   * 05 "Archive": archives each issue of an owned workspace whose status
   * category has been COMPLETED for `autoArchive.completedDays` or CANCELED
   * for `autoArchive.canceledDays`, counted from the later of entering the
   * status and its last RESTORE. Returns the issues it archived.
   */
  async autoArchive(): Promise<string[]> {
    const now = this.clock.nowMs();
    const archived: string[] = [];
    for (const issue of await this.index.archiveCandidates()) {
      const project = await this.documents.project(issue.project_id);
      const days =
        issue.status_category === "COMPLETED"
          ? project?.autoArchive.completedDays
          : project?.autoArchive.canceledDays;
      if (!days || now - issue.since.getTime() < days * DAY_MS) continue;
      if (!(await this.owned(issue.project_id))) continue;
      const key = `archive:${issue.id}:${issue.since.toISOString()}`;
      if (!(await this.claim(key))) continue;
      await this.send(issue.id, [
        Issue.actions.archive({
          reason: "AUTO_ARCHIVE",
          at: this.clock.now().toISOString(),
        } as never),
      ]);
      archived.push(issue.id);
    }
    return archived;
  }

  /** The daily timer of 02 "Side effects": a first run soon after start, then every 24 hours. */
  startDailyJobs(): () => void {
    let cancel: () => void;
    const run = () => {
      cancel = this.clock.after(DAY_MS, run);
      this.autoArchive().catch((error: unknown) =>
        this.fail("auto-archive", error),
      );
      purgeNotifications(this.clock.now()).catch((error: unknown) =>
        this.fail("notifier-purge", error),
      );
    };
    cancel = this.clock.after(FIRST_ARCHIVE_DELAY_MS, run);
    return () => cancel();
  }

  /** A deleted issue: relations pointing at it go, and its children become top-level. */
  private async issueDeleted(entry: OperationWithContext, issueId: string) {
    const relations = await this.index.relationsTo(issueId);
    const children = await this.index.childrenOf(issueId);
    const projectId = relations[0]?.project_id ?? children[0]?.project_id;
    if (!projectId || !(await this.owned(projectId))) return;
    if (!(await this.claim(entry.operation.id))) return;
    const at = this.clock.now().toISOString();
    for (const relation of relations)
      await this.send(relation.issue_id, [
        Issue.actions.removeRelation({ id: relation.id, at }),
      ]);
    for (const child of children)
      await this.send(child.id, [
        Issue.actions.setParent({
          parentId: null,
          reason: "PARENT_DELETED",
          at,
        } as never),
      ]);
  }

  /**
   * Adoption (04 "Building and adopting a policy"). A document whose `auth`
   * scope has no operation yet, and whose policy is a template of its type
   * that this release knows, gets every roster grant again from the bot. A
   * document on an earlier template version, adopted or not, is then brought
   * to the current version: the current template's grants are set and the
   * earlier version's removed, so it ends with exactly the current template.
   * The version reached is recorded per document, so each version is adopted
   * once. An off-template document is left alone; the index quarantines it.
   */
  private async adopt(entry: OperationWithContext) {
    const raw = entry.context.resultingState;
    if (!raw) return;
    const header = (
      JSON.parse(raw) as { header?: { revision?: Record<string, number> } }
    ).header;
    const authRevision = header?.revision?.auth ?? 0;
    const auth = authStateOf(entry);
    if (!auth) return;
    // Most operations come after adoption to the current version, and a
    // grant id names its version, so those stop here without a lookup.
    const prefix = `iy${this.currentVersion}-`;
    if (
      authRevision > 0 &&
      (auth.grants ?? []).every((grant) =>
        String((grant as { id?: unknown }).id).startsWith(prefix),
      )
    )
      return;
    const { documentType, documentId } = entry.context;
    const projectId =
      documentType === DOCUMENT_TYPES.project
        ? documentId
        : documentType === DOCUMENT_TYPES.plan
          ? await this.documents.projectIdOfIssue?.(
              globalStateOf<{ issueId?: string }>(entry)?.issueId ?? "",
            )
          : globalStateOf<{ projectId?: string }>(entry)?.projectId;
    if (!projectId) return;
    const workspace =
      documentType === DOCUMENT_TYPES.project
        ? await this.ownedProjectDocument(entry)
        : await this.owned(projectId);
    if (!workspace) return;
    const match = matchTemplate(
      documentType,
      auth,
      workspace.rosters,
      workspace.botAddresses,
      this.templates,
    );
    if (!match) return;
    const upgrade = match.version !== this.currentVersion;
    if (!upgrade && authRevision > 0) return;
    // createWorkspace and createProject adopt what they create themselves.
    if (
      !upgrade &&
      documentType === DOCUMENT_TYPES.project &&
      signerOf(entry).appKey === this.workspaces.hostKey
    )
      return;
    if (!(await this.recordAdoption(documentId))) return;
    const actions: Action[] =
      authRevision === 0
        ? adoptionGrants(auth).map((grant) => setGrant({ grant }) as Action)
        : [];
    if (upgrade) {
      const current = this.templates
        .get(this.currentVersion)
        ?.[documentType]?.(workspace.rosters, match.foundingBotAddress);
      if (!current) return;
      const keep = new Set(current.grants.map((grant) => grant.id));
      // Setting first keeps an auth administrator in the policy while the
      // earlier version's grants are removed.
      actions.push(
        ...current.grants.map((grant) => setGrant({ grant }) as Action),
        ...((auth.grants ?? []) as { id: string }[])
          .filter((grant) => !keep.has(grant.id))
          .map((grant) => removeGrant({ id: grant.id }) as Action),
      );
    }
    await this.send(documentId, actions);
  }

  /**
   * Records that a document is adopted at the current version. Returns false
   * when it already was, by a redelivery or another drive's instance.
   */
  private async recordAdoption(documentId: string): Promise<boolean> {
    const row = await this.db
      .insertInto("automation_adoptions")
      .values({
        document_id: documentId,
        version: this.currentVersion,
        adopted_at: this.clock.now(),
      })
      .onConflict((oc) =>
        oc
          .column("document_id")
          .doUpdateSet((eb) => ({
            version: eb.ref("excluded.version"),
            adopted_at: eb.ref("excluded.adopted_at"),
          }))
          .where("automation_adoptions.version", "<", this.currentVersion),
      )
      .returning("document_id")
      .executeTakeFirst();
    return row !== undefined;
  }

  /** A project's own state names its workspace, before any index or cache has it. */
  private async ownedProjectDocument(entry: OperationWithContext) {
    const workspaceId = globalStateOf<{ workspaceId?: string }>(
      entry,
    )?.workspaceId;
    if (workspaceId && workspaceMoving(workspaceId)) return undefined;
    const info = workspaceId
      ? await this.workspaces.info(workspaceId)
      : undefined;
    return info && info.bot.current === this.workspaces.hostKey
      ? info
      : undefined;
  }
}

type SetAgentInput = {
  agentId?: string;
  sessionId?: string | null;
  state?: string | null;
  at?: string;
};

/**
 * Whether a `SET_AGENT` on an Issue v2 took the issue from no working
 * session to one. `state` is the issue after the operation. Another session
 * counts as working only when it is stored working and reads live at the
 * operation's `at`: one with no update for 30 minutes doesn't count. The
 * operation's own session didn't work before when it works since `at`: a
 * session that kept working keeps its `startedAt`.
 */
export function startedFirstSession(
  state: AgentsState,
  input: SetAgentInput,
): boolean {
  if (input.state === "FINISHED" || !input.at) return false;
  const at = input.at;
  const sessions = sessionsOf(state);
  const row = sessions.find((session) =>
    isSession(session, input.agentId, input.sessionId),
  );
  if (row?.state !== "WORKING" || row.startedAt !== at) return false;
  return !sessions.some(
    (session) =>
      session !== row && session.state === "WORKING" && !isStaleAt(session, at),
  );
}
