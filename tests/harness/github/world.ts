/**
 * A workspace, a project and the recorded GitHub double, with the real
 * reducers over in-memory documents, for github-sync's processor tests.
 * Writes are signed by the bot unless a test signs as a member, and each
 * applied operation is delivered to the service as `onOperations` would.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action, OperationWithContext, PHDocument } from "document-model";
import { generateId } from "document-model";
import { Project } from "../../../document-models/project/index.js";
import { projectDefaults } from "../../../document-models/project/defaults.js";
import { Issue } from "../../../document-models/issue/index.js";
import { Workspace } from "../../../document-models/workspace/index.js";
import { signedBy } from "../../../document-models/shared/testing.js";
import {
  APP_PRIVATE_KEY,
  APP_PUBLIC_KEY,
  GitHubDouble,
  type RepoState,
} from "./index.js";
import { TestClock } from "../clock/index.js";
import type { Clock } from "../../../processors/shared/index.js";
import {
  memoryRateLimits,
  resetClientState,
} from "../../../processors/github-sync/client.js";
import { up } from "../../../processors/github-sync/migrations.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../../packages/agent-client/src/version.js";
import { ROUTES, serve } from "../../../processors/github-sync/routes.js";
import { AutomationService } from "../../../processors/automation/service.js";
import { up as upAutomation } from "../../../processors/automation/processor.js";
import { WRITE_GAP_MS } from "../../../processors/github-sync/config.js";
import type { GithubSyncDB } from "../../../processors/github-sync/schema.js";
import {
  GithubSyncService,
  type ServicePorts,
} from "../../../processors/github-sync/service.js";
import { TokenSources } from "../../../processors/github-sync/sources.js";
import { installationRef } from "../../../processors/github-sync/app.js";
import { TokenStore } from "../../../processors/github-sync/store.js";
import { clearHostCache } from "../../../processors/github-sync/hosts.js";
import {
  projectOf,
  issueOf,
  workspaceOf,
  type ProjectView,
  type IssueView,
  type WorkspaceView,
} from "../../../processors/github-sync/views.js";

export const BOT = "0x00000000000000000000000000000000000000b0";
export const BOT_KEY = "did:key:bot";
export const ALICE = "0x00000000000000000000000000000000000000a1";
export const BOB = "0x00000000000000000000000000000000000000b2";
export const WORKSPACE_ID = "workspace-1";
export const DRIVE_ID = "drive-1";
export const APP_ID = "424242";

type Doc = PHDocument & { state: { global: unknown } };

const MODELS: Record<
  string,
  {
    reducer: (doc: never, action: never) => unknown;
    utils: { createDocument(): unknown };
  }
> = {
  "issueyard/issue": Issue,
  "issueyard/project": Project,
  "issueyard/workspace": Workspace,
};

process.env.ISSUEYARD_TOKEN_KEY ??= Buffer.alloc(32, 7).toString("base64");

/** What reaches GitHub: the double in CI, the real service in the staging suite. */
export type Transport = {
  fetch: typeof fetch;
  resolveHost: (host: string) => Promise<string[]>;
  exec: GitHubDouble["exec"];
  clientId: string;
};

/** The clock a world runs on: a `TestClock`, or wall time in the staging suite. */
export type WorldClock =
  | TestClock
  | (Clock & { iso(): string; advance(ms: number): void });

export class World {
  readonly docs = new Map<string, Doc>();
  readonly numbers: string[] = [];
  readonly delivered: OperationWithContext[] = [];
  service!: GithubSyncService;
  /** The automation processor's service, for the PR moves of 08 "Automation". */
  automation!: AutomationService;
  db!: IRelationalDb<GithubSyncDB>;
  /** Set to make the next `createInDrive` throw, as a crash would. */
  crashOn: ((step: string, documentId: string) => boolean) | null = null;
  projectId = "";
  readonly rosters = {
    owners: "roster-owners",
    admins: "roster-admins",
    members: "roster-members",
    guests: "roster-guests",
    bots: "roster-bots",
  };

  readonly clock: WorldClock;
  readonly github: GitHubDouble;
  readonly transport: Transport;

  constructor(clock: WorldClock, github: GitHubDouble, transport?: Transport) {
    this.clock = clock;
    this.github = github;
    this.transport = transport ?? github;
  }

  static async start(start = "2026-03-02T10:00:00Z"): Promise<World> {
    resetClientState();
    clearHostCache();
    const clock = new TestClock(start);
    const github = new GitHubDouble({ now: () => clock.nowMs() });
    const world = new World(clock, github);
    await world.open();
    return world;
  }

  /** A fresh service over the same tables and documents: a Switchboard restart. */
  async open(): Promise<void> {
    this.db ??=
      createTestRelationalDb() as unknown as IRelationalDb<GithubSyncDB>;
    await up(this.db);
    resetClientState();
    const store = new TokenStore(
      this.db,
      this.clock,
      this.transport.resolveHost,
    );
    const sources = new TokenSources(store, {
      clock: this.clock,
      exec: this.transport.exec,
      clientId: () => this.transport.clientId,
      app: () => ({ appId: APP_ID, privateKey: APP_PRIVATE_KEY }),
      http: {
        fetch: this.transport.fetch,
        resolveHost: this.transport.resolveHost,
        rates: memoryRateLimits(),
      },
    });
    const ports: ServicePorts = {
      clock: this.clock,
      read: async (id) => this.docs.get(id),
      execute: async (id, actions) => this.apply(id, actions, BOT, BOT_KEY),
      createInDrive: async (_driveId, document) => {
        if (this.crashOn?.("create", document.header.id))
          throw new Error("crash");
        if (this.docs.has(document.header.id))
          throw new Error("Document already exists");
        this.docs.set(document.header.id, document as Doc);
      },
      reserveNumbers: async (_projectId, ids) => {
        for (const id of ids)
          if (!this.numbers.includes(id)) this.numbers.push(id);
        return ids.map((id) => this.numbers.indexOf(id) + 1);
      },
      sortKeys: async (projectId, statusId) =>
        this.issues()
          .filter((t) => t.projectId === projectId && t.statusId === statusId)
          .map((t) => t.sortKey),
      hostKey: () => BOT_KEY,
      sources,
      attachmentFragments: async (ids) => {
        const rows = await this.db
          .selectFrom("attachment_links")
          .select(["id", "markdown"])
          .where("id", "in", ids)
          .execute();
        return new Map(rows.map((row) => [row.id, row.markdown]));
      },
      issueByKey: async (workspaceId, projectKey, number) => {
        const project = [...this.docs.values()]
          .map((doc) => projectOf(doc))
          .find(
            (p) =>
              p?.workspaceId === workspaceId &&
              p.key?.toLowerCase() === projectKey.toLowerCase(),
          );
        return project
          ? this.issues().find(
              (t) =>
                t.projectId === project.id &&
                (t as { number?: number | null }).number === number,
            )?.id
          : undefined;
      },
      issuesWithLink: async (kind, key) =>
        this.issues()
          .filter((t) => t.links.some((l) => l.kind === kind && l.key === key))
          .map((t) => t.id),
      openPullLinks: async () =>
        this.issues().flatMap((t) =>
          t.links
            .filter((l) => l.kind === "PULL_REQUEST" && l.state !== "merged")
            .map((l) => ({ issue_id: t.id, key: l.key })),
        ),
      suppressPr: (issueId, key) => this.automation.suppressPr(issueId, key),
      workspaces: async () => this.ofType("issueyard/workspace"),
      issues: async () => this.ofType("issueyard/issue"),
      projects: async () => this.ofType("issueyard/project"),
    };
    this.service = new GithubSyncService(
      this.db,
      ports,
      () => this.github.clientId,
    );
    await upAutomation(this.db as never);
    this.automation = new AutomationService(
      this.db as never,
      {
        execute: async (id, _branch, actions) =>
          this.apply(id, actions, BOT, BOT_KEY),
      },
      {
        hostKey: BOT_KEY,
        workspaceOfProject: async (projectId) =>
          projectOf(this.docs.get(projectId))?.workspaceId,
        info: async () => ({
          bot: { current: BOT_KEY, previous: [] } as never,
          botAddresses: [BOT],
          rosters: this.rosters,
          agentKeys:
            (
              (this.docs.get(WORKSPACE_ID)?.state.global as {
                agents?: { appKey: string }[];
              }) ?? {}
            ).agents?.map((agent) => agent.appKey) ?? [],
        }),
      },
      {
        issuesInStatus: async (projectId, statusId) =>
          this.issues()
            .filter((t) => t.projectId === projectId && t.statusId === statusId)
            .map((t) => ({ id: t.id, sort_key: t.sortKey })),
        issuesWithLabel: async () => [],
        relationsTo: async () => [],
        childrenOf: async (issueId) =>
          this.issues()
            .filter(
              (t) => (t as { parentId?: string | null }).parentId === issueId,
            )
            .map((t) => ({ id: t.id, project_id: t.projectId })),
        archiveCandidates: async () => [],
        issuesInCycle: async () => [],
        issuesInInitiative: async () => [],
      },
      {
        project: async () => undefined,
        parentOf: async () => null,
        lastParentChange: async () => undefined,
        agentWasSet: async () => false,
        prProject: async (projectId) => {
          const state = this.docs.get(projectId)?.state.global as
            | {
                statuses: {
                  id: string;
                  category: string;
                  isDefault: boolean;
                }[];
                deletedStatuses?: { id: string; reassignTo: string }[];
                automation: {
                  prOpenedStatusId: string | null;
                  prMergedStatusId: string | null;
                  closeChildrenWhenParentCloses: boolean;
                };
              }
            | undefined;
          return state
            ? {
                statuses: state.statuses,
                deletedStatuses: state.deletedStatuses ?? [],
                prOpenedStatusId: state.automation.prOpenedStatusId,
                prMergedStatusId: state.automation.prMergedStatusId,
                closeChildrenWhenParentCloses:
                  state.automation.closeChildrenWhenParentCloses,
              }
            : undefined;
        },
        statusOf: async (issueId) =>
          this.docs.has(issueId) ? this.issue(issueId).statusId : undefined,
      },
      this.clock,
    );
    this.automation.pushQueue = (issueId, options) =>
      this.service.enqueuePush(issueId, {
        hold: options.hold as never,
      });
  }

  /** Gives an issue its number, as the allocator would. */
  async assignNumber(issueId: string, number: number): Promise<void> {
    await this.apply(
      issueId,
      [
        Issue.actions.assignNumber({
          number,
          projectId: this.issue(issueId).projectId,
          at: this.clock.iso(),
        }),
      ],
      BOT,
      BOT_KEY,
    );
  }

  private ofType(type: string) {
    return [...this.docs.values()].filter(
      (doc) => doc.header.documentType === type,
    ) as never[];
  }

  /** Applies actions with the real reducer, signed as `address`, and delivers each applied one. */
  async apply(
    id: string,
    actions: Action[],
    address: string,
    appKey: string,
  ): Promise<boolean> {
    let ok = true;
    for (const raw of actions) {
      if (this.crashOn?.("execute", id)) throw new Error("crash");
      const doc = this.docs.get(id);
      if (!doc) return false;
      const model = MODELS[doc.header.documentType];
      const action = {
        ...signedBy(raw, address, appKey),
        timestampUtcMs: this.clock.now().toISOString(),
      };
      const next = model.reducer(doc as never, action as never) as Doc;
      const operation = (
        next.operations as Record<string, unknown[]>
      ).global.at(-1) as {
        error?: string;
      };
      this.docs.set(id, next);
      if (operation?.error) {
        ok = false;
        continue;
      }
      const entry = {
        operation,
        context: {
          documentId: id,
          documentType: doc.header.documentType,
          scope: "global",
          branch: "main",
          ordinal: this.delivered.length + 1,
          resultingState: JSON.stringify(next.state),
        },
      } as unknown as OperationWithContext;
      this.delivered.push(entry);
      await this.service.onOperations([entry]);
      if (doc.header.documentType === "issueyard/issue")
        await this.automation.onOperations([entry]);
    }
    return ok;
  }

  /** As a member: Alice by default. */
  as(address: string, id: string, actions: Action[]) {
    return this.apply(id, actions, address, `did:key:${address.slice(2, 8)}`);
  }

  private create(type: string, id: string): Doc {
    const doc = MODELS[type].utils.createDocument() as Doc;
    (doc.header as { id: string }).id = id;
    this.docs.set(id, doc);
    return doc;
  }

  /** A workspace owned by this Switchboard, with Alice (admin) and Bob (member). */
  async workspace(): Promise<void> {
    for (const [role, id] of Object.entries(this.rosters))
      this.docs.set(id, {
        header: { id, documentType: "powerhouse/reactor-group" },
        state: {
          global: {
            members:
              role === "admins"
                ? [ALICE]
                : role === "members"
                  ? [BOB]
                  : role === "bots"
                    ? [BOT]
                    : [],
          },
        },
      } as never);
    this.create("issueyard/workspace", WORKSPACE_ID);
    const at = this.clock.iso();
    await this.apply(
      WORKSPACE_ID,
      [
        Workspace.actions.initWorkspace({
          name: "Acme",
          slug: "acme",
          switchboard: { address: BOT, appKey: BOT_KEY, url: null },
          rosters: this.rosters,
          settings: { defaultProjectId: null, autoWatch: true },
          at,
        }),
        ...[ALICE, BOB].map((address, index) =>
          Workspace.actions.upsertMemberProfile({
            profile: {
              id: `profile-${index}`,
              address,
              handle: index ? "bob" : "alice",
              displayName: index ? "Bob" : "Alice",
              avatarUrl: null,
              githubLogin: null,
              githubUserId: null,
              autoWatch: null,
              joinedAt: at,
            },
            at,
          }),
        ),
      ],
      BOT,
      BOT_KEY,
    );
  }

  /** Registers an agent that acts for Alice; returns its key, which signs with `asAgent`. */
  async agent(
    options: Partial<{
      access: "READ_ONLY" | "ISSUES";
      mayPostToGitHub: boolean;
    }> = {},
  ): Promise<string> {
    const appKey = `did:key:agent-${generateId().slice(0, 8)}`;
    await this.apply(
      WORKSPACE_ID,
      [
        Workspace.actions.registerAgent({
          entry: {
            id: generateId(),
            label: "Claude Code on alice-laptop",
            appKey,
            onBehalfOf: ALICE,
            access: options.access ?? "ISSUES",
            mayPostToGitHub: options.mayPostToGitHub ?? false,
            client: "issueyard-mcp",
            defaultProjectId: null,
            createdAt: this.clock.iso(),
            expiresAt: null,
            revokedAt: null,
          },
          at: this.clock.iso(),
        }),
      ],
      BOT,
      BOT_KEY,
    );
    return appKey;
  }

  /** As an agent's key for Alice, without the MCP route. */
  asAgent(appKey: string, id: string, actions: Action[]) {
    return this.apply(id, actions, ALICE, appKey);
  }

  /**
   * A project in the workspace. A restricted one has its own roster, which
   * holds Alice (an admin) and the `readers` (04 "Restricted projects").
   */
  async project(
    key = "WEB",
    options: { readers?: string[] } = {},
  ): Promise<string> {
    const id = `project-${key.toLowerCase()}`;
    const restricted = options.readers != null;
    const rosterId = restricted ? `roster-${id}` : null;
    if (rosterId)
      this.docs.set(rosterId, {
        header: { id: rosterId, documentType: "powerhouse/reactor-group" },
        state: { global: { members: [ALICE, ...options.readers!] } },
      } as never);
    this.create("issueyard/project", id);
    const defaults = projectDefaults(
      (name) => `status-${name.toLowerCase().replace(/ /g, "-")}`,
    );
    await this.apply(
      id,
      [
        Project.actions.initProject({
          workspaceId: WORKSPACE_ID,
          key,
          name: key,
          restricted,
          rosterId,
          ...defaults,
          at: this.clock.iso(),
        }),
      ],
      BOT,
      BOT_KEY,
    );
    await this.apply(
      WORKSPACE_ID,
      [
        Workspace.actions.registerProject({
          entry: {
            id: `entry-${id}`,
            projectId: id,
            key,
            driveId: DRIVE_ID,
            restricted,
            rosterId,
            archived: false,
          },
          at: this.clock.iso(),
        }),
      ],
      BOT,
      BOT_KEY,
    );
    this.projectId ||= id;
    return id;
  }

  /** A `GH_CLI` connection owned by Alice: `gh` is logged in as `login`. */
  async connectGhCli(login = "alice-gh", id = "connection-1"): Promise<string> {
    if (this.transport === this.github) this.github.ghLogin(login);
    await this.addConnection(id, {
      secretRef: `gh-cli:github.com:${login}`,
      kind: "GH_CLI",
      accountLogin: login,
      githubUserId: 1,
    });
    return id;
  }

  /**
   * An `APP_INSTALLATION` connection to a new installation of the team's
   * app that can read `repos`, added by the bot as an admin's grant would.
   */
  async connectInstallation(
    repos: Pick<RepoState, "id">[],
  ): Promise<{ connectionId: string; installationId: number }> {
    this.github.registerApp(APP_ID, APP_PUBLIC_KEY);
    const installationId = this.github.addInstallation(
      "acme",
      repos as RepoState[],
    );
    const connectionId = "connection-1";
    await this.addConnection(connectionId, {
      secretRef: installationRef(installationId),
      kind: "APP_INSTALLATION",
      accountLogin: "acme",
      githubUserId: null,
    });
    return { connectionId, installationId };
  }

  /** Stores the secret and adds Alice's connection to it, as the bot does. */
  private async addConnection(
    id: string,
    secret: {
      secretRef: string;
      kind: "GH_CLI" | "APP_INSTALLATION";
      accountLogin: string;
      githubUserId: number | null;
    },
  ): Promise<void> {
    await this.service.sources.store.putSecret({
      ...secret,
      ownerAddress: ALICE,
      host: "github.com",
    });
    await this.apply(
      WORKSPACE_ID,
      [
        Workspace.actions.addGithubConnection({
          connection: {
            id,
            host: "github.com",
            kind: secret.kind,
            accountLogin: secret.accountLogin,
            ownerAddress: ALICE,
            secretRef: secret.secretRef,
            createdAt: this.clock.iso(),
          },
          at: this.clock.iso(),
        }),
      ],
      BOT,
      BOT_KEY,
    );
  }

  /** Binds `repo` to the project as Alice, which starts its import. */
  async bind(
    repo: Pick<RepoState, "owner" | "name" | "id">,
    options: Partial<{
      connectionId: string;
      syncMode: "OFF" | "IMPORT" | "TWO_WAY";
      importClosedSince: string | null;
    }> = {},
  ): Promise<string> {
    const id = `repo-${generateId().slice(0, 8)}`;
    await this.as(ALICE, this.projectId, [
      Project.actions.addRepository({
        repository: {
          id,
          host: "github.com",
          owner: repo.owner,
          name: repo.name,
          githubRepoId: repo.id,
          connectionId: options.connectionId ?? "connection-1",
          syncMode: options.syncMode ?? "TWO_WAY",
          intakeStatusId: "status-backlog",
          importClosedSince: options.importClosedSince ?? null,
          isDefault: false,
          publishNewIssues: true,
        },
        at: this.clock.iso(),
      }),
    ]);
    return id;
  }

  /** The workspace and a bound repository with `count` open GitHub issues, imported. */
  async imported(options: {
    count: number;
    syncMode?: "IMPORT" | "TWO_WAY";
  }): Promise<{ repo: RepoState; repositoryId: string }> {
    await this.workspace();
    await this.project();
    await this.connectGhCli();
    const repo = this.github.addRepo({ owner: "acme", name: "api" });
    for (let i = 0; i < options.count; i++)
      this.github.addGitHubIssue(repo, {
        title: `Issue ${i + 1}`,
        body: `Body ${i + 1}`,
      });
    const repositoryId = await this.bind(repo, { syncMode: options.syncMode });
    await this.settle();
    return { repo, repositoryId };
  }

  /** A native issue Alice creates in the project. */
  async nativeIssue(
    input: Partial<{
      title: string;
      description: string;
      statusId: string;
      labelIds: string[];
      assignees: { address?: string; githubLogin?: string }[];
    }> = {},
  ): Promise<string> {
    const id = `issue-${generateId().slice(0, 8)}`;
    this.create("issueyard/issue", id);
    await this.as(ALICE, id, [
      Issue.actions.initIssue({
        projectId: this.projectId,
        title: input.title ?? "Native issue",
        description: input.description ?? "",
        revisionId: generateId(),
        statusId: input.statusId ?? "status-todo",
        sortKey: "a0",
        priority: "NONE",
        source: "NATIVE",
        labelIds: input.labelIds ?? [],
        assignees: input.assignees ?? [],
        at: this.clock.iso(),
      }),
    ]);
    return id;
  }

  /** Calls one github-sync route as `caller`, or without a token. */
  async route(
    method: "GET" | "POST",
    path: string,
    caller: string | null,
    input: {
      params?: Record<string, string>;
      query?: Record<string, string>;
      body?: unknown;
    } = {},
  ): Promise<{ status: number; body: unknown }> {
    const spec = ROUTES.find((r) => r.method === method && r.path === path);
    if (!spec) throw new Error(`No route ${method} ${path}`);
    const url = new URL(`https://switchboard.test/api/issueyard/${path}`);
    for (const [key, value] of Object.entries(input.query ?? {}))
      url.searchParams.set(key, value);
    const request = new Request(url, {
      method,
      headers: {
        "content-type": "application/json",
        [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      },
      ...(method === "POST" ? { body: JSON.stringify(input.body ?? {}) } : {}),
    });
    const response = await serve(
      spec,
      request,
      {
        params: input.params ?? {},
        user: caller ? ({ address: caller } as never) : undefined,
      },
      async () => this.service,
    );
    return { status: response.status, body: await response.json() };
  }

  /**
   * Lets every due run and push finish, then returns. The client keeps
   * writes on one token a second apart on the clock seam, so while work is
   * waiting on that gap the test clock steps to it, as wall time would.
   */
  async settle(): Promise<void> {
    let done = false;
    const all = this.service.scheduler.settle().finally(() => {
      done = true;
    });
    while (!done) {
      await Promise.race([
        all,
        new Promise((resolve) => setTimeout(resolve, 5)),
      ]);
      if (done || !("nextDueMs" in this.clock)) continue;
      const next = this.clock.nextDueMs();
      if (next != null && next - this.clock.nowMs() <= WRITE_GAP_MS)
        this.clock.set(next);
    }
    await all;
  }

  /** Runs the push queue's due rows now, as the next tick would. */
  async push(): Promise<void> {
    await this.service.scheduler.tick();
    await this.settle();
  }

  /** Moves the clock and lets the schedule run what fell due. */
  async advance(ms: number, step = 5_000): Promise<void> {
    for (let moved = 0; moved < ms; moved += step) {
      this.clock.advance(Math.min(step, ms - moved));
      await this.service.scheduler.tick();
      await this.settle();
    }
  }

  /** One minute of an app in use: the next run is due. */
  async poll(): Promise<void> {
    this.service.scheduler.noteActivity(WORKSPACE_ID);
    await this.advance(60_000);
  }

  /** The requests that changed something on GitHub. */
  writes() {
    return this.github.requests().filter((request) => request.method !== "GET");
  }

  workspaceView(): WorkspaceView {
    return workspaceOf(this.docs.get(WORKSPACE_ID))!;
  }

  projectView(id = this.projectId): ProjectView {
    return projectOf(this.docs.get(id))!;
  }

  issue(id: string): IssueView {
    return issueOf(this.docs.get(id))!;
  }

  issues(): IssueView[] {
    return [...this.docs.values()].flatMap((doc) => {
      const issue = issueOf(doc);
      return issue ? [issue] : [];
    });
  }

  issueOfGitHubIssue(
    number: number,
    githubRepoId?: number,
  ): IssueView | undefined {
    return this.issues().find(
      (t) =>
        t.github?.number === number &&
        (githubRepoId == null || t.github.githubRepoId === githubRepoId),
    );
  }

  operations(id: string): { type: string; signer?: string }[] {
    const doc = this.docs.get(id)!;
    return (
      (doc.operations as Record<string, { action: { type: string } }[]>)
        .global ?? []
    ).map((op) => ({ type: op.action.type }));
  }

  private closed = false;

  /** Closes the tables once; a second call does nothing. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.db.destroy();
  }
}
