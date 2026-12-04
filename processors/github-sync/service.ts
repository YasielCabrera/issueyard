/**
 * The github-sync service: one per Switchboard process. It reacts to the
 * operations that bind, change and remove repositories and that link or
 * stop tickets, runs the schedule, rebuilds its tables from documents, and
 * answers the routes and the three mutations of 08 "Routes and mutations".
 */
import type { Kysely } from "kysely";
import type { OperationWithContext } from "document-model";
import { Project } from "../../document-models/project/index.js";
import { Ticket } from "../../document-models/ticket/index.js";
import {
  actionType,
  applied,
  globalStateOf,
  operationTime,
  signerOf,
  type Clock,
} from "../shared/index.js";
import { Unauthorized } from "./client.js";
import { DeviceFlow } from "./device.js";
import { Engine, type EnginePorts, type RepoContext } from "./engine.js";
import { GitHubError } from "./errors.js";
import { descriptionHash } from "./body.js";
import { Scheduler } from "./schedule.js";
import type { GithubSyncDB } from "./schema.js";
import type { TokenSources } from "./sources.js";
import { SyncTables } from "./tables.js";
import {
  bodyContextOf,
  projectOf,
  ticketOf,
  workspaceOf,
  type ConnectionView,
  type StoredDocument,
  type TicketView,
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
  /** Every workspace document this Switchboard holds, for secret reference counts. */
  workspaces(): Promise<StoredDocument[]>;
  /** Every ticket document, for recovery. */
  tickets(): Promise<StoredDocument[]>;
  /** Every project document, for recovery. */
  projects(): Promise<StoredDocument[]>;
};

type Entry = OperationWithContext;

export class GithubSyncService {
  readonly tables: SyncTables;
  readonly engine: Engine;
  readonly scheduler: Scheduler;
  readonly device: DeviceFlow;
  readonly clock: Clock;
  /** `github.appClientId`: device flow is offered only when it is set (08 "Token sources"). */
  readonly clientId: () => string;

  readonly ports: ServicePorts;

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
      if (documentType === "ticket-landia/project") {
        if (type === "ADD_REPOSITORY") await this.repositoryAdded(entry);
        else if (type === "UPDATE_REPOSITORY")
          await this.repositoryChanged(entry);
        else if (type === "REMOVE_REPOSITORY")
          await this.repositoryRemoved(entry);
      } else if (documentType === "ticket-landia/ticket") {
        if (
          type === "LINK_ISSUE" ||
          type === "STOP_TRACKING" ||
          type === "RESUME_TRACKING" ||
          type === "REPOINT_ISSUE"
        )
          await this.linkChanged(entry);
      }
    }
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
    if (entry.context.documentType === "ticket-landia/workspace")
      workspaceId = entry.context.documentId;
    if (workspaceId) this.scheduler.noteActivity(workspaceId);
  }

  private async owner(workspaceId: string): Promise<WorkspaceView | undefined> {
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
    if (await this.tables.binding(input.id))
      void this.scheduler.runNow(input.id, false);
  }

  /**
   * A removed repository stops tracking its tickets with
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
      const ticket = ticketOf(await this.ports.read(link.ticketId));
      if (ticket?.github?.tracking === "TRACKED")
        await this.ports.execute(link.ticketId, [
          Ticket.actions.stopTracking({ reason: "REPOSITORY_REMOVED", at }),
        ]);
      await this.tables.putLink({
        ...link,
        tracking: "STOPPED",
        stoppedReason: "REPOSITORY_REMOVED",
      });
    }
    await this.tables.unbind(id);
  }

  /** Keeps the issue link table in step with `Ticket.github`, whoever changed it. */
  private async linkChanged(entry: Entry): Promise<void> {
    const ticket =
      ticketOf(stateDocument(entry)) ??
      ticketOf(await this.ports.read(entry.context.documentId));
    if (!ticket?.github) return;
    const project = projectOf(await this.ports.read(ticket.projectId));
    if (!project) return;
    await this.tables.putLink({
      workspaceId: project.workspaceId,
      githubRepoId: ticket.github.githubRepoId,
      number: ticket.github.number,
      ticketId: ticket.id,
      projectId: ticket.projectId,
      tracking: ticket.github.tracking,
      stoppedReason: ticket.github.stoppedReason,
    });
  }

  // ---- Recovery (03 "Switchboard-private tables") ----

  /**
   * Rebuilds what documents can rebuild, when the tables lost it: the
   * bindings from `Project.repositories`, the issue link table from
   * `Ticket.github` and the comment map from `Comment.github`. Cursors and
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
    for (const document of await this.ports.tickets()) {
      const ticket = ticketOf(document);
      const workspaceId = ticket && projects.get(ticket.projectId);
      if (!ticket?.github || !workspaceId) continue;
      if (!(await this.tables.linkOfTicket(ticket.id))) {
        await this.tables.putLink({
          workspaceId,
          githubRepoId: ticket.github.githubRepoId,
          number: ticket.github.number,
          ticketId: ticket.id,
          projectId: ticket.projectId,
          tracking: ticket.github.tracking,
          stoppedReason: ticket.github.stoppedReason,
        });
        counts.links += 1;
      }
      for (const comment of ticket.comments ?? []) {
        if (!comment.github) continue;
        await this.tables.putComment({
          workspaceId,
          githubRepoId: ticket.github.githubRepoId,
          githubCommentId: comment.github.commentId,
          ticketId: ticket.id,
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

  async workspaceOfTicket(ticketId: string): Promise<string | undefined> {
    const ticket = ticketOf(await this.ports.read(ticketId));
    return ticket ? this.workspaceOfProject(ticket.projectId) : undefined;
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
  async status(workspaceId: string) {
    const out = [];
    for (const binding of await this.tables.bindings()) {
      if (binding.workspaceId !== workspaceId) continue;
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
        error: !connection ? "Needs a connection" : (run?.lastError ?? null),
        pausedUntil: rate?.pausedUntil ?? null,
        importing: run?.importState
          ? { imported: run.importState.imported, total: run.importState.total }
          : null,
        openIssueCount: run?.openIssueCount ?? null,
        modeSwitch: binding.modeSwitchKeep,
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

  /** The binding preview: label mapping, open issues, tickets that can resume (08 "Binding"). */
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
    const labels = await client.get<{ name: string }[]>(
      `${base}/labels`,
      { per_page: 100 },
      { budget: "interactive" },
    );
    const project = projectOf(await this.ports.read(input.projectId));
    const names = (labels.body ?? []).map((label) => label.name);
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
      },
      openIssues: search.status === 200 ? search.body.total_count : null,
      resumable,
    };
  }

  /**
   * **Resume tracking N tickets** (08 "Binding"): for each ticket of this
   * project stopped with `REPOSITORY_REMOVED` whose issue lives in the new
   * binding's repository, as the bot: `REPOINT_ISSUE` when the owner or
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
      const ticket = ticketOf(await this.ports.read(link.ticketId));
      const github = ticket?.github;
      if (
        !github ||
        github.tracking !== "STOPPED" ||
        github.stoppedReason !== "REPOSITORY_REMOVED"
      )
        continue;
      const actions = [];
      if (github.owner !== repository.owner || github.name !== repository.name)
        actions.push(
          Ticket.actions.repointIssue({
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
      actions.push(Ticket.actions.resumeTracking({ repositoryId, at }));
      for (const action of actions)
        await this.ports.execute(link.ticketId, [action]);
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

  /** The mode-switch count: tracked tickets whose synced fields differ from `base`. */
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
      const ticket = ticketOf(await this.ports.read(link.ticketId));
      if (ticket?.github && differs(ticket, project.labels, body))
        differing += 1;
    }
    return differing;
  }

  async recordModeSwitch(repositoryId: string, keep: "LOCAL" | "REMOTE") {
    if (!(await this.tables.binding(repositoryId)))
      throw new GitHubError("NOT_FOUND", "No repository with this id.");
    await this.tables.setModeSwitch(repositoryId, keep);
  }

  async refreshTicket(ticketId: string): Promise<void> {
    const link = await this.tables.linkOfTicket(ticketId);
    const ticket = ticketOf(await this.ports.read(ticketId));
    if (!link || !ticket?.github)
      throw new GitHubError("NOT_FOUND", "No ticket with this id.");
    const context = await this.repoContext(ticket.github.repositoryId);
    await this.engine.refreshTicket(context, ticketId);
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
  ticket: TicketView,
  labels: { id: string; name: string }[],
  body: ReturnType<typeof bodyContextOf>,
): boolean {
  const base = ticket.github!.base;
  const names = ticket.labelIds.flatMap(
    (id) => labels.find((l) => l.id === id)?.name ?? [],
  );
  const same = (a: string[], b: string[]) =>
    a.length === b.length &&
    a.every((x) => b.some((y) => y.toLowerCase() === x.toLowerCase()));
  return (
    ticket.title !== base.title ||
    descriptionHash(ticket.description, body) !== base.bodyHash ||
    !same(names, base.labels)
  );
}
