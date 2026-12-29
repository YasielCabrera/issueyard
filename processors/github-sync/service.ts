/**
 * The github-sync service: one per Switchboard process. It reacts to the
 * operations that bind, change and remove repositories and that link or
 * stop issues, runs the schedule, rebuilds its tables from documents, and
 * answers the routes and the three mutations of 08 "Routes and mutations".
 */
import type { Kysely } from "kysely";
import type { IWebhookEndpoints } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { Project } from "../../document-models/project/index.js";
import { Issue } from "../../document-models/issue/index.js";
import {
  actionType,
  applied,
  globalStateOf,
  operationTime,
  signerOf,
  workspaceMoving,
  type Clock,
} from "../shared/index.js";
import { Unauthorized } from "./client.js";
import { DeviceFlow } from "./device.js";
import { Engine, type EnginePorts, type RepoContext } from "./engine.js";
import { GitHubError } from "./errors.js";
import { descriptionHash } from "./body.js";
import { stateOfStatus } from "./merge.js";
import { PUBLISH_ROW, PushQueue, type SyncedField } from "./push.js";
import { PUSH_CLOSE_MS, PUSH_DEBOUNCE_MS } from "./config.js";
import { PullRequests } from "./pulls.js";
import { Scheduler } from "./schedule.js";
import type { GithubSyncDB } from "./schema.js";
import type { TokenSources } from "./sources.js";
import { SyncTables } from "./tables.js";
import {
  bodyContextOf,
  projectOf,
  issueOf,
  workspaceOf,
  type ConnectionView,
  type StoredDocument,
  type IssueView,
  type WorkspaceView,
} from "./views.js";

export type Role = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
export const RANK: Record<Role, number> = {
  GUEST: 0,
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
};

export type ServicePorts = EnginePorts & {
  /** The physical drive confirmed by both containment edge representations. */
  driveOf?(id: string): Promise<string | undefined>;
  /** Every workspace document this Switchboard holds, for secret reference counts. */
  workspaces(): Promise<StoredDocument[]>;
  /** Every issue document, for recovery. */
  issues(): Promise<StoredDocument[]>;
  /** Every project document, for recovery. */
  projects(): Promise<StoredDocument[]>;
};

type Entry = OperationWithContext;

/** The issue operations that change a synced field (08 "What pushes"). */
const SYNCED: Record<string, SyncedField> = {
  SET_TITLE: "title",
  SET_DESCRIPTION: "description",
  ADD_LABEL: "labels",
  REMOVE_LABEL: "labels",
  ADD_ASSIGNEE: "assignees",
  REMOVE_ASSIGNEE: "assignees",
  SET_STATUS: "state",
};

const COMMENT_OPS: Record<string, "create" | "edit" | "delete"> = {
  ADD_COMMENT: "create",
  EDIT_COMMENT: "edit",
  DELETE_COMMENT: "delete",
};

type IssueState = {
  projectId?: string;
  statusId?: string;
  github?: {
    tracking?: string;
    base?: { state?: string };
  } | null;
  comments?: { id: string; internal: boolean }[];
  publishRequest?: { requestedAt: string } | null;
};

export class GithubSyncService {
  readonly tables: SyncTables;
  readonly engine: Engine;
  readonly scheduler: Scheduler;
  readonly push: PushQueue;
  readonly pulls: PullRequests;
  readonly device: DeviceFlow;
  readonly clock: Clock;
  /** `github.appClientId`: device flow is offered only when it is set (08 "Token sources"). */
  readonly clientId: () => string;

  readonly ports: ServicePorts;

  /** The `github` webhook endpoints; set by the factory on a hosted Switchboard with a secret. */
  webhooks: IWebhookEndpoints | undefined;

  constructor(
    db: Kysely<GithubSyncDB>,
    ports: ServicePorts,
    clientId: () => string,
  ) {
    this.ports = ports;
    this.clock = ports.clock;
    this.tables = new SyncTables(db);
    this.engine = new Engine(this.tables, ports);
    this.scheduler = new Scheduler(this.engine, this.tables, ports.clock);
    this.push = new PushQueue(this.tables, this.engine, ports);
    this.pulls = new PullRequests(this.tables, ports);
    this.engine.pullStep = (context) => this.pulls.pass(context);
    this.scheduler.onTick(() => this.push.runDue());
    this.scheduler.onTick(() => this.pulls.unboundTick());
    this.device = new DeviceFlow(ports.sources, clientId, ports.clock);
    this.clientId = clientId;
  }

  get sources(): TokenSources {
    return this.ports.sources;
  }

  // ---- Operations ----

  async onOperations(entries: Entry[]): Promise<void> {
    for (const entry of entries) {
      if (!applied(entry)) continue;
      const type = actionType(entry);
      const documentType = entry.context.documentType;
      await this.noteSigner(entry);
      if (documentType === "issueyard/project") {
        if (type === "ADD_REPOSITORY") await this.repositoryAdded(entry);
        else if (type === "UPDATE_REPOSITORY")
          await this.repositoryChanged(entry);
        else if (type === "REMOVE_REPOSITORY")
          await this.repositoryRemoved(entry);
        else if (type === "UPDATE_LABEL") await this.labelChanged(entry);
        if (type === "UPDATE_STATUS") await this.statusChanged(entry);
        else {
          const project = projectOf(stateDocument(entry));
          if (project?.statuses) this.rememberCategories(project);
        }
      } else if (documentType === "issueyard/issue") {
        if (
          type === "LINK_GITHUB_ISSUE" ||
          type === "STOP_TRACKING" ||
          type === "RESUME_TRACKING" ||
          type === "REPOINT_GITHUB_ISSUE"
        )
          await this.linkChanged(entry);
        await this.issueOperation(entry);
      } else if (documentType === "issueyard/workspace") {
        if (type === "SET_MEMBER_GITHUB" || type === "UPSERT_MEMBER_PROFILE")
          await this.memberLoginChanged(entry);
      }
    }
  }

  private isBot(entry: Entry): boolean {
    const hostKey = this.ports.hostKey();
    return !!hostKey && signerOf(entry).appKey === hostKey;
  }

  /**
   * The push queue's side of an issue operation (08 "Push queue", "Loop
   * prevention"). Operations the bot signed never queue a push: they are
   * GitHub's own values coming in, or bot jobs that call `enqueuePush`.
   */
  private async issueOperation(entry: Entry): Promise<void> {
    const type = actionType(entry);
    const issueId = entry.context.documentId;
    if (type === "STOP_TRACKING") return this.push.drop(issueId);
    if (this.isBot(entry)) return;
    const state = globalStateOf<IssueState>(entry);
    await this.push.noteEdit(issueId);
    const denied = await this.postingDenied(entry, state);
    if (type === "REQUEST_PUBLISH") {
      if (denied) return;
      return this.push.enqueuePublish(
        issueId,
        new Date(state?.publishRequest?.requestedAt ?? operationTime(entry)),
      );
    }
    if (type === "CANCEL_PUBLISH") return this.push.drop(issueId, PUBLISH_ROW);
    if (state?.github?.tracking !== "TRACKED") return;
    if (denied) return this.holdForAgent(entry, state);
    const comment = COMMENT_OPS[type];
    if (comment) {
      const id = (entry.operation.action.input as { id: string }).id;
      const internal = state.comments?.find((c) => c.id === id)?.internal;
      if (internal === false)
        await this.push.enqueueComment(issueId, id, comment);
      return;
    }
    const field = SYNCED[type];
    if (field) {
      const closing =
        field === "state" &&
        !!state.statusId &&
        !!state.projectId &&
        (await this.crossesLine(state));
      return this.push.enqueue(issueId, {
        delayMs: closing ? PUSH_CLOSE_MS : PUSH_DEBOUNCE_MS,
        release: [field],
      });
    }
    if (
      type === "RESOLVE_CONFLICT" ||
      type === "LINK_GITHUB_ISSUE" ||
      type === "RESUME_TRACKING"
    )
      return this.push.enqueue(issueId, { delayMs: PUSH_CLOSE_MS });
  }

  /**
   * 08 "Agents and GitHub": an operation signed by a registered agent's key
   * counts as a member's only while that agent may post to GitHub, has
   * `ISSUES` access and isn't revoked. The route checks this first; this
   * catches an operation the agent's key signed without passing it.
   */
  private async postingDenied(
    entry: Entry,
    state: IssueState | undefined,
  ): Promise<boolean> {
    const appKey = signerOf(entry).appKey;
    if (!appKey || !state?.projectId) return false;
    const workspaceId = await this.workspaceOfProject(state.projectId);
    const workspace = workspaceId
      ? workspaceOf(await this.ports.read(workspaceId))
      : undefined;
    const agent = workspace?.agents.find((item) => item.appKey === appKey);
    if (!agent) return false;
    return !(
      agent.mayPostToGitHub &&
      agent.access === "ISSUES" &&
      !agent.revokedAt
    );
  }

  /**
   * Holds the synced field an agent that may not post changed, so the push
   * worker leaves it out until a member changes it or sends it. Comments
   * and the state within open categories send nothing, so they hold nothing.
   */
  private async holdForAgent(entry: Entry, state: IssueState): Promise<void> {
    const field = SYNCED[actionType(entry)];
    if (!field) return;
    if (
      field === "state" &&
      !(state.statusId && (await this.crossesLine(state)))
    )
      return;
    await this.push.enqueue(entry.context.documentId, {
      hold: [field],
      holdReason: "AGENT",
    });
  }

  private async crossesLine(state: IssueState): Promise<boolean> {
    const project = projectOf(await this.ports.read(state.projectId!));
    if (!project) return false;
    return (
      stateOfStatus(state.statusId!, project.statuses) !==
      (state.github?.base?.state ?? "OPEN")
    );
  }

  /** Tracked issues of a workspace's `TWO_WAY` repositories, with their link rows. */
  private async trackedIssues(
    filter: (binding: { projectId: string; repositoryId: string }) => boolean,
  ) {
    const out = [];
    for (const binding of await this.tables.bindings()) {
      if (!filter(binding)) continue;
      const project = projectOf(await this.ports.read(binding.projectId));
      const repository = project?.repositories.find(
        (item) => item.id === binding.repositoryId,
      );
      if (repository?.syncMode !== "TWO_WAY") continue;
      for (const link of await this.tables.linksOfRepo(
        binding.workspaceId,
        binding.githubRepoId,
      )) {
        if (link.tracking !== "TRACKED") continue;
        const issue = issueOf(await this.ports.read(link.issueId));
        if (issue?.github?.tracking === "TRACKED") out.push(issue);
      }
    }
    return out;
  }

  /** A renamed label pushes under its new name (08 "Labels"); the old one stays on GitHub. */
  private async labelChanged(entry: Entry): Promise<void> {
    const { id } = entry.operation.action.input as { id: string };
    const projectId = entry.context.documentId;
    for (const issue of await this.trackedIssues(
      (binding) => binding.projectId === projectId,
    ))
      if (issue.labelIds.includes(id)) await this.push.enqueue(issue.id);
  }

  /** A member's GitHub login changes what a push sends for them (08 "Mapping GitHub logins"). */
  private async memberLoginChanged(entry: Entry): Promise<void> {
    const input = entry.operation.action.input as {
      address?: string;
      profile?: { address?: string };
    };
    const address = (input.address ?? input.profile?.address)?.toLowerCase();
    if (!address) return;
    const workspaceId = entry.context.documentId;
    const workspace = await this.owner(workspaceId);
    if (!workspace) return;
    for (const issue of await this.trackedIssues(() => true))
      if (
        (await this.workspaceOfProject(issue.projectId)) === workspaceId &&
        issue.assignees.some((a) => a.address?.toLowerCase() === address)
      )
        await this.push.enqueue(issue.id);
  }

  /**
   * P16 (08 "Status configuration"): a status whose category moved across
   * the closed line while tracked issues use it holds their state until an
   * admin confirms; moving it back clears the hold. The categories last
   * seen per project tell which side a status was on.
   */
  private readonly categories = new Map<string, Map<string, string>>();

  private async statusChanged(entry: Entry): Promise<void> {
    const projectId = entry.context.documentId;
    const project =
      projectOf(stateDocument(entry)) ??
      projectOf(await this.ports.read(projectId));
    if (!project) return;
    const input = entry.operation.action.input as {
      id: string;
      category?: string;
    };
    const seen = this.categories.get(projectId);
    const before = seen?.get(input.id);
    this.rememberCategories(project);
    if (!input.category || !before) return;
    const closed = (category: string) =>
      category === "COMPLETED" || category === "CANCELED";
    const db = this.tables.db;
    const hold = await db
      .selectFrom("repository_status_holds")
      .selectAll()
      .where("project_id", "=", projectId)
      .where("status_id", "=", input.id)
      .executeTakeFirst();
    if (hold) {
      if (closed(hold.previous_category) === closed(input.category))
        await db
          .deleteFrom("repository_status_holds")
          .where("project_id", "=", projectId)
          .where("status_id", "=", input.id)
          .execute();
      return;
    }
    if (closed(before) === closed(input.category)) return;
    const held = (
      await this.trackedIssues((binding) => binding.projectId === projectId)
    )
      .filter((issue) => issue.statusId === input.id)
      .map((issue) => issue.id);
    if (!held.length) return;
    await db
      .insertInto("repository_status_holds")
      .values({
        project_id: projectId,
        status_id: input.id,
        previous_category: before,
        issue_ids: JSON.stringify(held),
      })
      .execute();
  }

  private rememberCategories(project: {
    id: string;
    statuses: { id: string; category: string }[];
  }) {
    this.categories.set(
      project.id,
      new Map(project.statuses.map((status) => [status.id, status.category])),
    );
  }

  /** P16 **Confirm**: clears the hold and queues a push for each held issue. */
  async confirmStatusHold(
    projectId: string,
    statusId: string,
  ): Promise<number> {
    const db = this.tables.db;
    const hold = await db
      .selectFrom("repository_status_holds")
      .selectAll()
      .where("project_id", "=", projectId)
      .where("status_id", "=", statusId)
      .executeTakeFirst();
    if (!hold) throw new GitHubError("NOT_FOUND", "No hold for this status.");
    await db
      .deleteFrom("repository_status_holds")
      .where("project_id", "=", projectId)
      .where("status_id", "=", statusId)
      .execute();
    const issues = JSON.parse(hold.issue_ids) as string[];
    for (const issueId of issues)
      await this.push.enqueue(issueId, { delayMs: PUSH_DEBOUNCE_MS });
    return issues.length;
  }

  /** The status holds of a project, for the status route. */
  async statusHolds(projectId: string) {
    const rows = await this.tables.db
      .selectFrom("repository_status_holds")
      .selectAll()
      .where("project_id", "=", projectId)
      .execute();
    return rows.map((row) => ({
      statusId: row.status_id,
      previousCategory: row.previous_category,
      issues: (JSON.parse(row.issue_ids) as string[]).length,
    }));
  }

  /**
   * `enqueuePush` (08 "Push queue"): bot jobs that change synced fields for
   * reasons other than GitHub call it, because bot operations queue nothing.
   */
  async enqueuePush(
    issueId: string,
    options: { hold?: SyncedField[] } = {},
  ): Promise<void> {
    const issue = issueOf(await this.ports.read(issueId));
    if (issue?.github?.tracking !== "TRACKED") return;
    await this.push.enqueue(issueId, {
      delayMs: PUSH_CLOSE_MS,
      hold: options.hold,
      // Automation holds the state only after an agent's operation (D29).
      ...(options.hold?.length ? { holdReason: "AGENT_AUTOMATION" } : {}),
    });
  }

  /** A client's write means someone uses the workspace: poll every 60 s. */
  private async noteSigner(entry: Entry): Promise<void> {
    const signer = signerOf(entry);
    if (!signer.address || signer.appKey === this.ports.hostKey()) return;
    const state = globalStateOf<{ workspaceId?: string; projectId?: string }>(
      entry,
    );
    let workspaceId = state?.workspaceId;
    if (!workspaceId && state?.projectId)
      workspaceId = projectOf(
        await this.ports.read(state.projectId),
      )?.workspaceId;
    if (entry.context.documentType === "issueyard/workspace")
      workspaceId = entry.context.documentId;
    if (workspaceId) this.scheduler.noteActivity(workspaceId);
  }

  private async owner(workspaceId: string): Promise<WorkspaceView | undefined> {
    if (workspaceMoving(workspaceId)) return undefined;
    const workspace = workspaceOf(await this.ports.read(workspaceId));
    return workspace?.switchboard?.appKey === this.ports.hostKey()
      ? workspace
      : undefined;
  }

  private async repositoryAdded(entry: Entry): Promise<void> {
    const input = (
      entry.operation.action.input as {
        repository: { id: string; githubRepoId: number };
      }
    ).repository;
    const project = projectOf(await this.ports.read(entry.context.documentId));
    if (!project || !(await this.owner(project.workspaceId))) return;
    if (!project.repositories.some((item) => item.id === input.id)) return;
    const known = await this.tables.binding(input.id);
    if (known) return;
    const binding = await this.tables.bind({
      workspaceId: project.workspaceId,
      githubRepoId: input.githubRepoId,
      projectId: project.id,
      repositoryId: input.id,
      boundAt: operationTime(entry),
    });
    if (binding && binding.repositoryId !== input.id) {
      const other = projectOf(await this.ports.read(binding.projectId));
      await this.ports.execute(project.id, [
        Project.actions.setSyncStatus({
          repositoryId: input.id,
          lastError: `Already bound to project ${other?.key ?? ""}`.trim(),
          at: this.clock.now().toISOString(),
        }),
      ]);
      return;
    }
    if (binding) {
      await this.engine.beginImport(binding);
      void this.scheduler.runNow(binding.repositoryId, false);
    }
  }

  private async repositoryChanged(entry: Entry): Promise<void> {
    const input = entry.operation.action.input as {
      id: string;
      syncMode?: string;
      connectionId?: string;
    };
    if (input.syncMode == null && input.connectionId == null) return;
    const binding = await this.tables.binding(input.id);
    if (!binding || !(await this.owner(binding.workspaceId))) return;
    if (input.connectionId != null) {
      const links = await this.tables.linksOfRepo(
        binding.workspaceId,
        binding.githubRepoId,
      );
      await this.push.wake(links.map((link) => link.issueId));
    }
    if (input.syncMode === "TWO_WAY") {
      await this.modeSwitched(binding.repositoryId);
      return;
    }
    void this.scheduler.runNow(input.id, false);
  }

  /**
   * IMPORT or OFF to TWO_WAY (08 "Sync modes"): one inbound pass first,
   * then the recorded answer: LOCAL queues every issue that still differs
   * from `base`, REMOTE takes GitHub's values and queues nothing. Without
   * an answer nothing pushes, and the repository row shows the question.
   */
  private async modeSwitched(repositoryId: string): Promise<void> {
    const binding = await this.tables.binding(repositoryId);
    if (!binding) return;
    const keep = binding.modeSwitchKeep;
    if (keep !== "LOCAL" && keep !== "REMOTE") {
      await this.tables.setModeSwitch(repositoryId, "PENDING");
      return;
    }
    await this.scheduler.runNow(repositoryId, false);
    await this.applyModeSwitch(repositoryId, keep);
  }

  private async applyModeSwitch(
    repositoryId: string,
    keep: "LOCAL" | "REMOTE",
  ): Promise<void> {
    const binding = (await this.tables.binding(repositoryId))!;
    await this.tables.setModeSwitch(repositoryId, null);
    const context = await this.engine.context(binding);
    if (!context || typeof context === "string") return;
    for (const link of await this.tables.linksOfRepo(
      binding.workspaceId,
      binding.githubRepoId,
    )) {
      if (link.tracking !== "TRACKED") continue;
      const issue = issueOf(await this.ports.read(link.issueId));
      if (issue?.github?.tracking !== "TRACKED") continue;
      const outgoing = await this.push.outgoing(context, issue);
      if (!Object.keys(outgoing).length) continue;
      if (keep === "LOCAL") {
        await this.push.enqueue(issue.id);
        continue;
      }
      await this.engine.takeRemote(context, issue);
    }
  }

  /**
   * A removed repository stops tracking its issues with
   * `REPOSITORY_REMOVED` and sends nothing to GitHub (08 "Binding").
   */
  private async repositoryRemoved(entry: Entry): Promise<void> {
    const { id } = entry.operation.action.input as { id: string };
    const binding = await this.tables.binding(id);
    if (!binding || !(await this.owner(binding.workspaceId))) return;
    const at = this.clock.now().toISOString();
    for (const link of await this.tables.linksOfRepo(
      binding.workspaceId,
      binding.githubRepoId,
    )) {
      if (link.tracking !== "TRACKED" || link.projectId !== binding.projectId)
        continue;
      const issue = issueOf(await this.ports.read(link.issueId));
      if (issue?.github?.tracking === "TRACKED")
        await this.ports.execute(link.issueId, [
          Issue.actions.stopTracking({ reason: "REPOSITORY_REMOVED", at }),
        ]);
      await this.tables.putLink({
        ...link,
        tracking: "STOPPED",
        stoppedReason: "REPOSITORY_REMOVED",
      });
    }
    await this.tables.unbind(id);
  }

  /** Keeps the GitHub issue link table in step with `Issue.github`, whoever changed it. */
  private async linkChanged(entry: Entry): Promise<void> {
    const issue =
      issueOf(stateDocument(entry)) ??
      issueOf(await this.ports.read(entry.context.documentId));
    if (!issue?.github) return;
    const project = projectOf(await this.ports.read(issue.projectId));
    if (!project) return;
    await this.tables.putLink({
      workspaceId: project.workspaceId,
      githubRepoId: issue.github.githubRepoId,
      number: issue.github.number,
      issueId: issue.id,
      projectId: issue.projectId,
      tracking: issue.github.tracking,
      stoppedReason: issue.github.stoppedReason,
    });
  }

  // ---- Recovery (03 "Switchboard-private tables") ----

  /**
   * Rebuilds what documents can rebuild, when the tables lost it: the
   * bindings from `Project.repositories`, the GitHub issue link table from
   * `Issue.github` and the comment map from `Comment.github`. Cursors and
   * ETags start again, which costs one full poll.
   */
  async recover(): Promise<{
    bindings: number;
    links: number;
    comments: number;
  }> {
    const counts = { bindings: 0, links: 0, comments: 0 };
    const owned = new Map<string, boolean>();
    const isOwned = async (workspaceId: string) => {
      if (!owned.has(workspaceId))
        owned.set(workspaceId, !!(await this.owner(workspaceId)));
      return owned.get(workspaceId)!;
    };
    const projects = new Map<string, string>();
    for (const document of await this.ports.projects()) {
      const project = projectOf(document);
      if (!project?.workspaceId || !(await isOwned(project.workspaceId)))
        continue;
      projects.set(project.id, project.workspaceId);
      for (const repository of project.repositories ?? []) {
        if (await this.tables.binding(repository.id)) continue;
        const binding = await this.tables.bind({
          workspaceId: project.workspaceId,
          githubRepoId: repository.githubRepoId,
          projectId: project.id,
          repositoryId: repository.id,
          boundAt: new Date(0),
        });
        if (binding?.repositoryId === repository.id) counts.bindings += 1;
      }
    }
    for (const document of await this.ports.issues()) {
      const issue = issueOf(document);
      const workspaceId = issue && projects.get(issue.projectId);
      if (!issue?.github || !workspaceId) continue;
      if (!(await this.tables.linkOfIssue(issue.id))) {
        await this.tables.putLink({
          workspaceId,
          githubRepoId: issue.github.githubRepoId,
          number: issue.github.number,
          issueId: issue.id,
          projectId: issue.projectId,
          tracking: issue.github.tracking,
          stoppedReason: issue.github.stoppedReason,
        });
        counts.links += 1;
      }
      for (const comment of issue.comments ?? []) {
        if (!comment.github) continue;
        await this.tables.putComment({
          workspaceId,
          githubRepoId: issue.github.githubRepoId,
          githubCommentId: comment.github.commentId,
          issueId: issue.id,
          commentId: comment.id,
        });
        counts.comments += 1;
      }
    }
    return counts;
  }

  // ---- Roles ----

  /** The caller's role from the workspace's rosters, or null when no roster holds them. */
  async roleOf(workspaceId: string, caller: string): Promise<Role | null> {
    const workspace = workspaceOf(await this.ports.read(workspaceId));
    if (!workspace?.rosters) return null;
    const address = caller.toLowerCase();
    const holds = async (rosterId: string) => {
      const roster = await this.ports.read(rosterId);
      const members =
        (roster?.state.global as { members?: string[] } | undefined)?.members ??
        [];
      return members.some((item) => item.toLowerCase() === address);
    };
    if (await holds(workspace.rosters.owners)) return "OWNER";
    if (await holds(workspace.rosters.admins)) return "ADMIN";
    if (await holds(workspace.rosters.members)) return "MEMBER";
    if (await holds(workspace.rosters.guests)) return "GUEST";
    return null;
  }

  /**
   * Whether the caller reads the project's issues: a restricted project
   * only through its own roster; owners and admins always (04 "Restricted
   * projects").
   */
  async canReadProject(
    projectId: string,
    caller: string,
    role: Role,
  ): Promise<boolean> {
    if (RANK[role] >= RANK.ADMIN) return true;
    const project = projectOf(await this.ports.read(projectId));
    if (!project?.restricted) return true;
    const roster = project.rosterId
      ? await this.ports.read(project.rosterId)
      : undefined;
    const members =
      (roster?.state.global as { members?: string[] } | undefined)?.members ??
      [];
    return members.some((item) => item.toLowerCase() === caller.toLowerCase());
  }

  async primaryDrive(workspaceId: string, driveId: string) {
    if (
      !driveId ||
      !this.ports.driveOf ||
      (await this.ports.driveOf(workspaceId)) !== driveId
    )
      return false;
    return !!(await this.owner(workspaceId));
  }

  async primaryProject(
    workspaceId: string,
    driveId: string,
    projectId: string,
  ) {
    if (
      !this.ports.driveOf ||
      (await this.ports.driveOf(projectId)) !== driveId
    )
      return false;
    const workspace = await this.owner(workspaceId);
    const entries = workspace?.projects.filter(
      (entry) => entry.projectId === projectId,
    );
    if (
      entries?.length !== 1 ||
      entries[0].driveId !== driveId ||
      entries[0].restricted
    )
      return false;
    const project = projectOf(await this.ports.read(projectId));
    return (
      !!project && !project.restricted && project.workspaceId === workspaceId
    );
  }

  async workspace(workspaceId: string): Promise<WorkspaceView | undefined> {
    return workspaceOf(await this.ports.read(workspaceId));
  }

  async workspaceOfProject(projectId: string): Promise<string | undefined> {
    return projectOf(await this.ports.read(projectId))?.workspaceId;
  }

  async workspaceOfRepository(
    repositoryId: string,
  ): Promise<string | undefined> {
    return (await this.tables.binding(repositoryId))?.workspaceId;
  }

  async workspaceOfIssue(issueId: string): Promise<string | undefined> {
    const issue = issueOf(await this.ports.read(issueId));
    return issue ? this.workspaceOfProject(issue.projectId) : undefined;
  }

  // ---- Connections and their secrets ----

  async connection(
    workspaceId: string,
    connectionId: string,
  ): Promise<ConnectionView | undefined> {
    return (await this.workspace(workspaceId))?.githubConnections.find(
      (item) => item.id === connectionId,
    );
  }

  /** The workspaces on this Switchboard whose connections name `secretRef`. */
  async workspacesUsing(
    secretRef: string,
  ): Promise<{ id: string; name: string }[]> {
    return (await this.ports.workspaces())
      .map(workspaceOf)
      .filter(
        (workspace): workspace is WorkspaceView =>
          !!workspace?.githubConnections?.some(
            (item) => item.secretRef === secretRef,
          ),
      )
      .map((workspace) => ({ id: workspace.id, name: workspace.name }));
  }

  /** "Reconnect needed" when the store no longer holds the connection's secret. */
  async connectionState(connection: ConnectionView) {
    const secret = await this.tables.db
      .selectFrom("github_secrets")
      .select("secret_ref")
      .where("secret_ref", "=", connection.secretRef)
      .executeTakeFirst();
    if (!secret)
      return { state: "RECONNECT_NEEDED" as const, pausedUntil: null };
    try {
      const client = await this.sources.client(connection.secretRef);
      const until = await client.blockedUntil("background");
      return until
        ? { state: "RATE_LIMITED" as const, pausedUntil: until.toISOString() }
        : { state: "CONNECTED" as const, pausedUntil: null };
    } catch (error) {
      if (error instanceof Unauthorized)
        return { state: "RECONNECT_NEEDED" as const, pausedUntil: null };
      throw error;
    }
  }

  // ---- Repositories ----

  async repoContext(repositoryId: string): Promise<RepoContext> {
    const binding = await this.tables.binding(repositoryId);
    if (!binding)
      throw new GitHubError("NOT_FOUND", "No repository with this id.");
    const context = await this.engine.context(binding);
    if (context === null)
      throw new GitHubError("NOT_FOUND", "No repository with this id.");
    if (typeof context === "string")
      throw new GitHubError("RECONNECT_NEEDED", context);
    return context;
  }

  /** The live status of every repository of a workspace (the `status` route). */
  async status(
    workspaceId: string,
    readable: (projectId: string) => Promise<boolean> = async () => true,
  ) {
    const out = [];
    for (const binding of await this.tables.bindings()) {
      if (binding.workspaceId !== workspaceId) continue;
      if (!(await readable(binding.projectId))) continue;
      const run = await this.tables.run(binding.repositoryId);
      const cursor = await this.tables.cursor(binding.repositoryId);
      const project = projectOf(await this.ports.read(binding.projectId));
      const repository = project?.repositories.find(
        (r) => r.id === binding.repositoryId,
      );
      const workspace = await this.workspace(workspaceId);
      const connection = workspace?.githubConnections.find(
        (item) => item.id === repository?.connectionId,
      );
      const rate = connection
        ? await this.connectionState(connection).catch(() => null)
        : null;
      out.push({
        repositoryId: binding.repositoryId,
        projectId: binding.projectId,
        lastRunAt: run?.lastRunAt?.toISOString() ?? null,
        lastSyncedAt: run?.lastSyncedAt?.toISOString() ?? null,
        nextRunAt: cursor.nextRunAt?.toISOString() ?? null,
        lastDeliveryAt:
          (
            await this.tables.lastDelivery(binding.repositoryId)
          )?.toISOString() ?? null,
        error: !connection ? "Needs a connection" : (run?.lastError ?? null),
        pausedUntil: rate?.pausedUntil ?? null,
        importing: run?.importState
          ? { imported: run.importState.imported, total: run.importState.total }
          : null,
        openGitHubIssueCount: run?.openGitHubIssueCount ?? null,
        modeSwitch: binding.modeSwitchKeep,
        statusHolds: await this.statusHolds(binding.projectId),
      });
    }
    const workspace = await this.workspace(workspaceId);
    const connections = [];
    for (const connection of workspace?.githubConnections ?? [])
      connections.push({
        id: connection.id,
        ...(await this.connectionState(connection).catch(() => ({
          state: "CONNECTED" as const,
          pausedUntil: null,
        }))),
      });
    return { repositories: out, connections, deviceFlow: !!this.clientId() };
  }

  /** The binding preview: label mapping, open GitHub issues, issues that can resume (08 "Binding"). */
  async preview(input: {
    workspaceId: string;
    projectId: string;
    connection: ConnectionView;
    githubRepoId: number;
  }) {
    const client = await this.sources.client(input.connection.secretRef);
    const repo = await client.get<{ owner: { login: string }; name: string }>(
      `/repositories/${input.githubRepoId}`,
      undefined,
      { budget: "interactive" },
    );
    if (repo.status !== 200)
      throw new GitHubError("NOT_FOUND", "No repository with this id.");
    const base = `/repos/${repo.body.owner.login}/${repo.body.name}`;
    const labels = await client.get<{ name: string; color?: string }[]>(
      `${base}/labels`,
      { per_page: 100 },
      { budget: "interactive" },
    );
    const project = projectOf(await this.ports.read(input.projectId));
    const remote = labels.body ?? [];
    const names = remote.map((label) => label.name);
    const matching = names.filter((name) =>
      project?.labels.some(
        (label) => label.name.toLowerCase() === name.toLowerCase(),
      ),
    );
    const search = await client.get<{ total_count: number }>(
      "/search/issues",
      { q: `repo:${repo.body.owner.login}/${repo.body.name} is:issue is:open` },
      { budget: "interactive" },
    );
    const resumable = (
      await this.tables.linksOfRepo(input.workspaceId, input.githubRepoId)
    ).filter(
      (link) =>
        link.projectId === input.projectId &&
        link.tracking === "STOPPED" &&
        link.stoppedReason === "REPOSITORY_REMOVED",
    ).length;
    return {
      labels: {
        matching: matching.length,
        toCreate: names.length - matching.length,
        missing: remote
          .filter((label) => !matching.includes(label.name))
          .map((label) => ({
            name: label.name.slice(0, 50),
            color: `#${(label.color || "ededed").replace(/^#/, "")}`,
          })),
      },
      openGitHubIssues: search.status === 200 ? search.body.total_count : null,
      resumable,
    };
  }

  /**
   * **Resume tracking N issues** (08 "Binding"): for each issue of this
   * project stopped with `REPOSITORY_REMOVED` whose GitHub issue lives in the new
   * binding's repository, as the bot: `REPOINT_GITHUB_ISSUE` when the owner or
   * name changed, then `RESUME_TRACKING` with the new binding's id.
   */
  async resumeTracking(repositoryId: string): Promise<number> {
    const binding = await this.tables.binding(repositoryId);
    if (!binding)
      throw new GitHubError("NOT_FOUND", "No repository with this id.");
    const project = projectOf(await this.ports.read(binding.projectId));
    const repository = project?.repositories.find(
      (item) => item.id === repositoryId,
    );
    if (!repository)
      throw new GitHubError("NOT_FOUND", "No repository with this id.");
    const at = this.clock.now().toISOString();
    let resumed = 0;
    for (const link of await this.tables.linksOfRepo(
      binding.workspaceId,
      binding.githubRepoId,
    )) {
      if (
        link.projectId !== binding.projectId ||
        link.stoppedReason !== "REPOSITORY_REMOVED"
      )
        continue;
      const issue = issueOf(await this.ports.read(link.issueId));
      const github = issue?.github;
      if (
        !github ||
        github.tracking !== "STOPPED" ||
        github.stoppedReason !== "REPOSITORY_REMOVED"
      )
        continue;
      const actions = [];
      if (github.owner !== repository.owner || github.name !== repository.name)
        actions.push(
          Issue.actions.repointGithubIssue({
            repositoryId,
            githubRepoId: binding.githubRepoId,
            owner: repository.owner,
            name: repository.name,
            number: github.number,
            nodeId: github.nodeId,
            url: github.url.replace(
              `/${github.owner}/${github.name}/`,
              `/${repository.owner}/${repository.name}/`,
            ),
            at,
          }),
        );
      actions.push(Issue.actions.resumeTracking({ repositoryId, at }));
      for (const action of actions)
        await this.ports.execute(link.issueId, [action]);
      await this.push.enqueue(link.issueId, { delayMs: PUSH_CLOSE_MS });
      await this.tables.putLink({
        ...link,
        tracking: "TRACKED",
        stoppedReason: null,
      });
      resumed += 1;
    }
    if (resumed) void this.scheduler.runNow(repositoryId, false);
    return resumed;
  }

  /** The mode-switch count: tracked issues whose synced fields differ from `base`. */
  async differences(repositoryId: string): Promise<number> {
    const binding = await this.tables.binding(repositoryId);
    if (!binding)
      throw new GitHubError("NOT_FOUND", "No repository with this id.");
    const workspace = (await this.workspace(binding.workspaceId))!;
    const project = projectOf(await this.ports.read(binding.projectId))!;
    const body = bodyContextOf(workspace);
    let differing = 0;
    for (const link of await this.tables.linksOfRepo(
      binding.workspaceId,
      binding.githubRepoId,
    )) {
      if (link.tracking !== "TRACKED") continue;
      const issue = issueOf(await this.ports.read(link.issueId));
      if (issue?.github && differs(issue, project.labels, body)) differing += 1;
    }
    return differing;
  }

  /**
   * Records the mode-switch answer. When the repository already switched
   * and the question is open, the answer applies at once.
   */
  async recordModeSwitch(repositoryId: string, keep: "LOCAL" | "REMOTE") {
    const binding = await this.tables.binding(repositoryId);
    if (!binding)
      throw new GitHubError("NOT_FOUND", "No repository with this id.");
    await this.tables.setModeSwitch(repositoryId, keep);
    if (binding.modeSwitchKeep === "PENDING") {
      await this.scheduler.runNow(repositoryId, false);
      await this.applyModeSwitch(repositoryId, keep);
    }
  }

  /** An issue's push state, for `GET issues/<issueId>` and the issue's GitHub line. */
  async pushState(issueId: string) {
    const rows = await this.push.rows(issueId);
    const fields = rows.find((row) => row.commentId === "");
    const publish = rows.find((row) => row.commentId === PUBLISH_ROW);
    return {
      push: fields
        ? {
            queued: fields.dueAt.getFullYear() < 9999,
            error: fields.error,
            rejected: fields.rejected,
            heldFields: fields.heldFields,
            heldReason: fields.holdReason,
          }
        : null,
      comments: rows
        .filter((row) => row.commentId !== "" && row.commentId !== PUBLISH_ROW)
        .map((row) => ({
          commentId: row.commentId,
          error: row.error,
          unposted: row.error === "NOT_CONNECTED",
        })),
      publish: publish
        ? { queued: !publish.error, error: publish.error }
        : null,
    };
  }

  async refreshIssue(issueId: string): Promise<void> {
    const link = await this.tables.linkOfIssue(issueId);
    const issue = issueOf(await this.ports.read(issueId));
    if (!link || !issue?.github)
      throw new GitHubError("NOT_FOUND", "No issue with this id.");
    const context = await this.repoContext(issue.github.repositoryId);
    await this.engine.refreshIssue(context, issueId);
  }
}

function stateDocument(entry: Entry): StoredDocument | undefined {
  const state = globalStateOf<unknown>(entry);
  return state
    ? {
        header: {
          id: entry.context.documentId,
          documentType: entry.context.documentType,
        },
        state: { global: state },
      }
    : undefined;
}

function differs(
  issue: IssueView,
  labels: { id: string; name: string }[],
  body: ReturnType<typeof bodyContextOf>,
): boolean {
  const base = issue.github!.base;
  const names = issue.labelIds.flatMap(
    (id) => labels.find((l) => l.id === id)?.name ?? [],
  );
  const same = (a: string[], b: string[]) =>
    a.length === b.length &&
    a.every((x) => b.some((y) => y.toLowerCase() === x.toLowerCase()));
  return (
    issue.title !== base.title ||
    descriptionHash(issue.description, body) !== base.bodyHash ||
    !same(names, base.labels)
  );
}
