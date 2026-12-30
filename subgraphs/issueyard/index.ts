import {
  Subgraph,
  type SchemaBuilder,
  type ScopedRouteHandle,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { readFileSync } from "node:fs";
import {
  allocatorStarted,
  hostIdentity,
  lookupNumber,
} from "../../processors/allocator/index.js";
import {
  fullTextAvailable,
  indexErrors,
  onIndexChanged,
  queryLatency,
  IssueIndex,
} from "../../processors/issue-index/index.js";
import {
  assertMinimumClientVersion,
  minimumClientVersion,
  onRosterOperation,
} from "../../processors/shared/index.js";
import { workspacesByDrive } from "./drive-graph.js";
import { DriveIcons } from "./drive-icon.js";
import * as admin from "./admin.js";
import {
  verifiedWorkspace,
  readRosterOperations,
  RosterSync,
  type OwnedWorkspace,
} from "./roster-sync.js";
import { withClientGate } from "./client-version.js";
import { fail, unauthenticated } from "./errors.js";
import * as github from "./github.js";
import { cycleEntries } from "./cycles.js";
import { inboxEntries, watchSync } from "./inbox.js";
import { initiativeEntries } from "./initiatives.js";
import { widgetEntries } from "./widgets.js";
import { createAccountEntry, sharingEntries } from "./sharing-entries.js";
import { restoreReplicas, stopReplicas } from "./replicas.js";
import { requireOwnedWorkspace } from "./owner-guard.js";
import { noteGitHubActivity } from "../../processors/github-sync/index.js";
import * as plans from "./plans.js";
import * as reads from "./reads.js";
import { handleClaim, installDir } from "./bootstrap-claim.js";
import { bridgeBundle, setupScript } from "./bridge-setup.js";
import { desktopDelegation, handleHostKey, hostRenown } from "./host-key.js";
import { handleBackup } from "./desktop-backup.js";
import { handleRestore } from "./desktop-restore.js";
import { ModelUpgrades, upgradeStore } from "./upgrade-gate.js";
import { sharing, sharingStarted } from "../../processors/sharing/index.js";
import {
  agentLastUsed,
  tailnet,
  type Tailnet,
  type TailnetStatus,
} from "../../processors/agent-gateway/index.js";
import { delegationHeld } from "./agent-delegation.js";
import {
  AccountInfo,
  ActivityPage,
  AddGitHubConnectionInput,
  AgentInfo,
  AgentGrantInput,
  ApproveAgentInput,
  ChangeBatch,
  CreateProjectInput,
  CreateProjectResult,
  CreateWorkspaceInput,
  CreateWorkspaceResult,
  GitHubConnectionInfo,
  IndexStatus,
  PlanRevisionPage,
  PlanRow,
  RefResult,
  RelationRow,
  RepoConflictCount,
  SearchHit,
  ServerInfo,
  IssueCounts,
  IssueGroup,
  IssuePage,
  IssueQuery,
  IssueRow,
} from "./schema.js";

export { RenownReadModelSubgraph } from "./renown-read-model.js";
export { IssueyardPublicSubgraph } from "./public.js";

const required = { required: true } as const;

type Request = Parameters<IssueyardSubgraph["clientsOf"]>[0] & {
  user?: { address?: string };
  headers?: Record<string, string | string[] | undefined> | Headers;
};

/** The verified caller's address, lowercase; UNAUTHENTICATED without one (18 "Caller"). */
function callerOf(request: Request): string {
  const address = request?.user?.address;
  return address ? address.toLowerCase() : unauthenticated();
}

function header(request: Request, name: string): string | undefined {
  const headers = request?.headers;
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === "function")
    return (headers as Headers).get(name) ?? undefined;
  const value = (headers as Record<string, string | string[] | undefined>)[
    name
  ];
  return Array.isArray(value) ? value[0] : value;
}

/** What `ask` learns about Tailscale, told to this desktop's owner alone. */
async function ownerTailnet(
  user: { address: string } | undefined,
  ask: (net: Tailnet) => Promise<TailnetStatus>,
): Promise<Response> {
  const net = tailnet();
  const owner = net?.owner();
  return Response.json(
    net && owner && owner === user?.address.toLowerCase()
      ? await ask(net)
      : {
          state: "unavailable",
          dnsName: null,
          serving: null,
          missing: [],
          sync: { url: null },
        },
  );
}

/** The package's version, from its `package.json` in the source tree or beside `dist/`. */
function packageVersion(): string {
  for (const path of ["../../package.json", "../../../package.json"])
    try {
      const read = readFileSync(new URL(path, import.meta.url), "utf8");
      return (JSON.parse(read) as { version: string }).version;
    } catch {
      // Try the next layout.
    }
  return "0.0.0";
}

/** `serverInfo`, and `publicServerInfo` of the public subgraph. */
export function serverInfo(trustedTeamMode = false, database?: object) {
  return {
    version: packageVersion(),
    minimumClientVersion: minimumClientVersion(),
    appKey: hostIdentity(database)?.key ?? "",
    trustedTeamMode,
    primaryDriveScope: true,
    desktopApp: process.env.ISSUEYARD_DESKTOP_SHELL === "1",
  };
}

/** Connections with an `indexChanges` subscription open. */
const openChanges = new WeakSet<object>();

/** Shared by an `indexChanges` iterator and its loop, so return() can stop the loop. */
type Control = { stopped: boolean; owned: boolean; wake?: () => void };

let rosterSync:
  | { job: RosterSync; tables: unknown; unsubscribe: () => void }
  | undefined;

/**
 * The index subgraph of spec 18: the desktop's first-run routes, the install
 * claim and the host key's delegation, and the GraphQL fields that 18 tags
 * M1 to M6. The M5 and M6 entries come from cycles.ts, initiatives.ts,
 * inbox.ts and widgets.ts.
 */
export class IssueyardSubgraph extends Subgraph {
  static override readonly subgraphName = "issueyard";

  static override getSchema(
    builder: SchemaBuilder<IssueyardSubgraph>,
  ): readonly SubgraphSchemaEntry<IssueyardSubgraph>[] {
    const schema = withClientGate(builder);
    const workspaceId = ph.PHID(required);
    return [
      schema.query("issueGroups", {
        args: {
          query: ph.ref(IssueQuery, required),
          firstPerGroup: ph.Int({ required: true, defaultValue: 0 }),
        },
        type: ph.list(ph.ref(IssueGroup, required), required),
        resolve: ({ args, request, subgraph }) =>
          queryLatency.time(
            "issueGroups",
            async () =>
              reads.issueGroups(
                subgraph.index(),
                await subgraph.scope(request, args.query.workspaceId),
                args.query as reads.IssueQueryInput,
                args.firstPerGroup,
              ) as never,
          ),
      }),
      schema.query("listIssues", {
        args: {
          query: ph.ref(IssueQuery, required),
          groupKey: ph.String(),
          subGroupKey: ph.String(),
          first: ph.Int({ required: true, defaultValue: 50 }),
          after: ph.String(),
        },
        type: ph.ref(IssuePage, required),
        resolve: ({ args, request, subgraph }) =>
          queryLatency.time(
            "listIssues",
            async () =>
              reads.listIssues(
                subgraph.index(),
                await subgraph.scope(request, args.query.workspaceId),
                args.query as reads.IssueQueryInput,
                args,
              ) as never,
          ),
      }),
      schema.query("listIssueIds", {
        args: {
          query: ph.ref(IssueQuery, required),
          limit: ph.Int({ required: true, defaultValue: 5000 }),
        },
        type: ph.list(ph.PHID(required), required),
        resolve: async ({ args, request, subgraph }) =>
          reads.listIssueIds(
            subgraph.index(),
            await subgraph.scope(request, args.query.workspaceId),
            args.query as reads.IssueQueryInput,
            args.limit,
          ) as never,
      }),
      schema.query("issuesByIds", {
        args: { workspaceId, ids: ph.list(ph.PHID(required), required) },
        type: ph.list(ph.ref(IssueRow, required), required),
        resolve: async ({ args, request, subgraph }) =>
          reads.issuesByIds(
            subgraph.index(),
            await subgraph.scope(request, args.workspaceId),
            args.ids,
          ) as never,
      }),
      schema.query("searchIssues", {
        args: {
          workspaceId,
          text: ph.String(required),
          projectId: ph.PHID(),
          includeArchived: ph.Boolean({ required: true, defaultValue: false }),
          first: ph.Int({ required: true, defaultValue: 20 }),
        },
        type: ph.list(ph.ref(SearchHit, required), required),
        resolve: ({ args, request, subgraph }) => {
          const mode = fullTextAvailable() ? "full-text" : "degraded";
          return queryLatency.time(
            mode === "full-text" ? "searchIssues" : "searchIssuesDegraded",
            async () =>
              reads.searchIssues(
                subgraph.index(),
                await subgraph.scope(request, args.workspaceId),
                args,
                mode,
              ) as never,
          );
        },
      }),
      schema.query("resolveRef", {
        args: { workspaceId, ref: ph.String(required) },
        type: ph.ref(RefResult, required),
        resolve: async ({ args, request, subgraph }) =>
          reads.resolveRef(
            subgraph.index(),
            await subgraph.scope(request, args.workspaceId),
            args.ref,
            allocatorStarted() ? lookupNumber : undefined,
          ) as never,
      }),
      schema.query("firstSortKey", {
        args: {
          workspaceId,
          projectId: ph.PHID(required),
          statusId: ph.OID(required),
        },
        type: ph.String(),
        resolve: async ({ args, request, subgraph }) =>
          reads.firstSortKey(
            subgraph.index(),
            await subgraph.scope(request, args.workspaceId),
            args.projectId,
            args.statusId,
          ) as never,
      }),
      schema.query("issueCounts", {
        args: { workspaceId, projectId: ph.PHID(required) },
        type: ph.ref(IssueCounts, required),
        resolve: async ({ args, request, subgraph }) =>
          reads.issueCounts(
            subgraph.index(),
            await subgraph.scope(request, args.workspaceId),
            args.projectId,
          ) as never,
      }),
      schema.query("indexStatus", {
        args: { workspaceId },
        type: ph.ref(IndexStatus, required),
        resolve: async ({ args, request, subgraph }) => {
          const scope = await subgraph.scope(request, args.workspaceId);
          const [error] = await indexErrors();
          return (await reads.indexStatus(
            subgraph.index(),
            scope,
            await subgraph.issueNodes(request, scope),
            error,
          )) as never;
        },
      }),
      schema.query("issueChildren", {
        args: {
          workspaceId,
          parentIds: ph.list(ph.PHID(required), required),
          includeArchived: ph.Boolean({ required: true, defaultValue: false }),
        },
        type: ph.list(ph.ref(IssueRow, required), required),
        resolve: async ({ args, request, subgraph }) =>
          reads.issueChildren(
            subgraph.index(),
            await subgraph.scope(request, args.workspaceId),
            args.parentIds,
            args.includeArchived,
          ) as never,
      }),
      schema.query("issueRelations", {
        args: { workspaceId, issueIds: ph.list(ph.PHID(required), required) },
        type: ph.list(ph.ref(RelationRow, required), required),
        resolve: async ({ args, request, subgraph }) =>
          reads.issueRelations(
            subgraph.index(),
            await subgraph.scope(request, args.workspaceId),
            args.issueIds,
          ) as never,
      }),
      schema.query("account", {
        type: ph.ref(AccountInfo),
        resolve: ({ request, subgraph }) =>
          admin.accountInfo(subgraph.adminContext(request)) as Promise<never>,
      }),
      schema.query("serverInfo", {
        type: ph.ref(ServerInfo, required),
        resolve: async ({ subgraph }) =>
          serverInfo(
            await admin.probeTrustedTeam(
              subgraph.reactorClient,
              hostIdentity(subgraph.relationalDb)?.key ?? "",
            ),
            subgraph.relationalDb,
          ),
      }),
      schema.query("githubConflictCounts", {
        args: {
          workspaceId,
          projectIds: ph.list(ph.PHID(required)),
        },
        type: ph.list(ph.ref(RepoConflictCount, required), required),
        resolve: async ({ args, request, subgraph }) =>
          github.githubConflictCounts(
            subgraph.index(),
            await subgraph.scope(request, args.workspaceId),
            args.projectIds,
          ) as never,
      }),
      schema.subscription("indexChanges", {
        args: { workspaceId, cursor: ph.String(), primaryDriveId: ph.PHID() },
        type: ph.ref(ChangeBatch, required),
        subscribe: ({ args, request, subgraph }) =>
          subgraph.changes(
            request,
            args.workspaceId,
            args.cursor ?? null,
            args.primaryDriveId ?? undefined,
          ) as never,
      }),
      createAccountEntry(schema),
      schema.mutation("createWorkspace", {
        args: { input: ph.ref(CreateWorkspaceInput, required) },
        type: ph.ref(CreateWorkspaceResult, required),
        resolve: ({ args, request, subgraph }) =>
          admin.createWorkspace(
            subgraph.adminContext(request),
            args.input,
          ) as Promise<never>,
      }),
      schema.mutation("createProject", {
        args: { input: ph.ref(CreateProjectInput, required) },
        type: ph.ref(CreateProjectResult, required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          await requireOwnedWorkspace(context, args.input.workspaceId);
          return admin.createProject(context, args.input);
        },
      }),
      schema.mutation("setProjectKey", {
        args: {
          workspaceId,
          projectId: ph.PHID(required),
          key: ph.String(required),
        },
        type: ph.String(required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          await requireOwnedWorkspace(context, args.workspaceId);
          return admin.setProjectKey(context, args);
        },
      }),
      schema.mutation("deleteWorkspaceDocument", {
        args: { workspaceId, documentId: ph.PHID(required) },
        type: ph.Boolean(required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          await requireOwnedWorkspace(context, args.workspaceId);
          return admin.deleteWorkspaceDocument(context, args);
        },
      }),
      schema.mutation("setHandle", {
        args: { workspaceId, handle: ph.String(required) },
        type: ph.String(required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          await requireOwnedWorkspace(context, args.workspaceId);
          return admin.setHandle(context, args);
        },
      }),
      schema.mutation("setMemberName", {
        args: { workspaceId, displayName: ph.String(required) },
        type: ph.String(required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          await requireOwnedWorkspace(context, args.workspaceId);
          return admin.setMemberName(context, args);
        },
      }),
      schema.mutation("setMemberGitHub", {
        args: {
          workspaceId,
          address: ph.EthereumAddress(),
          connectionId: ph.OID(),
        },
        type: ph.Boolean(required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          await requireOwnedWorkspace(context, args.workspaceId);
          return github.setMemberGitHub(context, args);
        },
      }),
      schema.mutation("addGitHubConnection", {
        args: { input: ph.ref(AddGitHubConnectionInput, required) },
        type: ph.ref(GitHubConnectionInfo, required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          await requireOwnedWorkspace(context, args.input.workspaceId);
          return github.addGitHubConnection(
            context,
            args.input,
          ) as Promise<never>;
        },
      }),
      schema.mutation("removeGitHubConnection", {
        args: { workspaceId, id: ph.OID(required) },
        type: ph.Boolean(required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          await requireOwnedWorkspace(context, args.workspaceId);
          return github.removeGitHubConnection(context, args);
        },
      }),
      schema.mutation("clearDeadLetter", {
        args: { remoteName: ph.String(required), id: ph.String(required) },
        type: ph.Boolean(required),
        resolve: async ({ args, request, subgraph }) => {
          callerOf(request);
          if (!subgraph.isListedAdmin(request))
            fail(
              "FORBIDDEN",
              "Only an address in ADMINS clears a dead letter.",
              {
                requiredRole: "ADMINS",
              },
            );
          try {
            await (
              subgraph.syncManager as unknown as {
                clearDeadLetter(remoteName: string, id: string): Promise<void>;
              }
            ).clearDeadLetter(args.remoteName, args.id);
          } catch {
            fail("DEAD_LETTER_NOT_FOUND", "No dead letter with this id.");
          }
          return true;
        },
      }),
      schema.query("issuePlans", {
        args: {
          workspaceId,
          issueId: ph.PHID(required),
          includeArchived: ph.Boolean({ required: true, defaultValue: false }),
        },
        type: ph.list(ph.ref(PlanRow, required), required),
        resolve: async ({ args, request, subgraph }) =>
          plans.issuePlans(
            subgraph.index(),
            await subgraph.scope(request, args.workspaceId),
            args,
          ) as never,
      }),
      schema.query("planRevisions", {
        args: {
          workspaceId,
          planId: ph.PHID(required),
          revision: ph.Int(),
          withBody: ph.Boolean({ required: true, defaultValue: false }),
          first: ph.Int({ required: true, defaultValue: 50 }),
          after: ph.String(),
        },
        type: ph.ref(PlanRevisionPage, required),
        resolve: async ({ args, request, subgraph }) =>
          plans.planRevisions(
            subgraph.index(),
            await subgraph.scope(request, args.workspaceId),
            args,
          ) as never,
      }),
      schema.query("planActivity", {
        args: {
          workspaceId,
          issueId: ph.PHID(),
          planId: ph.PHID(),
          first: ph.Int({ required: true, defaultValue: 50 }),
          after: ph.String(),
        },
        type: ph.ref(ActivityPage, required),
        resolve: async ({ args, request, subgraph }) =>
          plans.planActivity(
            subgraph.index(),
            await subgraph.scope(request, args.workspaceId),
            args,
          ) as never,
      }),
      schema.query("agents", {
        args: { workspaceId },
        type: ph.list(ph.ref(AgentInfo, required), required),
        resolve: async ({ args, request, subgraph }) => {
          const agents = await admin.workspaceAgents(
            subgraph.adminContext(request),
            args.workspaceId,
          );
          // Null on a replica, which has no agent_calls (18 "Reads outside the index tables").
          const lastUsed = await agentLastUsed(
            subgraph.relationalDb,
            args.workspaceId,
          );
          return agents.map((agent) => ({
            ...agent,
            lastUsedAt: lastUsed.get(agent.id)?.toISOString() ?? null,
          }));
        },
      }),
      schema.mutation("approveAgent", {
        args: { input: ph.ref(ApproveAgentInput, required) },
        type: ph.list(ph.ref(AgentInfo, required), required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          const agents = await admin.approveAgent(
            context,
            args.input,
            (address, appKey) => delegationHeld(address, appKey),
          );
          return agents.map((agent) => ({ ...agent, lastUsedAt: null }));
        },
      }),
      schema.mutation("grantAgent", {
        args: {
          agentId: ph.OID(required),
          grant: ph.ref(AgentGrantInput, required),
        },
        type: ph.ref(AgentInfo, required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          const agent = await admin.grantAgent(
            context,
            args,
            (address, appKey) => delegationHeld(address, appKey),
          );
          return { ...agent, lastUsedAt: null };
        },
      }),
      schema.mutation("revokeAgent", {
        args: { workspaceId, agentId: ph.OID(required) },
        type: ph.Boolean(required),
        resolve: async ({ args, request, subgraph }) => {
          const context = subgraph.adminContext(request);
          await requireOwnedWorkspace(context, args.workspaceId);
          const agent = await admin.revokeAgent(context, args);
          // Refuse the key's cached credential at once on this Switchboard (10 "Expiry and revocation").
          subgraph.credentials.invalidateCredential(
            agent.onBehalfOf,
            1,
            agent.appKey,
          );
          return true;
        },
      }),
      ...cycleEntries(schema),
      ...initiativeEntries(schema),
      ...inboxEntries(schema),
      ...widgetEntries(schema),
      ...sharingEntries(schema),
    ];
  }

  /** The `issue-index` tables, read-only. */
  index(): reads.IndexReader {
    return IssueIndex.query("index", this.relationalDb);
  }

  /** The caller's readable drives of a workspace; NOT_FOUND when they read none. */
  async scope(
    request: unknown,
    workspaceId: string,
    primaryDriveId = header(request as Request, "x-issueyard-drive-id"),
    recheck = false,
  ): Promise<reads.Scope> {
    const caller = callerOf(request as Request);
    // A Connect client queried the index: GitHub polls every 60 s (08
    // "Schedule"). The recheck of an open subscription is not a query.
    if (!recheck) noteGitHubActivity(workspaceId);
    const scope = await reads.scopeOf(
      this.index(),
      workspaceId,
      caller,
      async (driveId) => {
        const filter = await this.indexAccess(request as never, driveId);
        if (filter.kind !== "none") return filter;
        // On 6.3.0-dev.17 the readable-documents read model behind
        // indexAccess never starts, so it serves only ADMINS. The drive's
        // table row is what roster sync gives a member, and every document
        // of a workspace drive grants read to every roster (04).
        const level = await this.documentPermissionService
          ?.getUserPermission(driveId, caller)
          .catch(() => null);
        return level ? { kind: "all" } : filter;
      },
      primaryDriveId,
    );
    if (primaryDriveId) this.icons?.opened(workspaceId);
    return scope;
  }

  /**
   * `indexStatus.total`: the issue file nodes of the scope's drives, read
   * as the caller (18 "Where each field reads"). Undefined when a drive
   * can't be listed, and the status then counts only indexed rows.
   */
  async issueNodes(
    request: unknown,
    scope: reads.Scope,
  ): Promise<number | undefined> {
    const drives = this.clientsOf(request as never).read.drives;
    let total = 0;
    try {
      for (const { driveId } of scope.drives) {
        let cursor = "";
        for (;;) {
          const page = await drives.listNodes(driveId, undefined, {
            cursor,
            limit: 1000,
          });
          total += page.results.filter(
            (node) =>
              node.kind === "file" &&
              (node as { documentType?: string }).documentType ===
                "issueyard/issue",
          ).length;
          if (!page.nextCursor) break;
          cursor = page.nextCursor;
        }
      }
    } catch {
      return undefined;
    }
    return total;
  }

  adminContext(request: unknown): admin.AdminContext {
    const caller = callerOf(request as Request);
    const host = hostIdentity(this.relationalDb);
    if (!host)
      fail("NOT_OWNER", "The allocator hasn't started on this Switchboard.");
    const hostHeader = header(request as Request, "host");
    return {
      caller,
      clients: this.clientsOf(request as never),
      botRead: this.readClient,
      permissions: this.documentPermissionService,
      index: this.index(),
      host,
      url:
        process.env.ISSUEYARD_HOME_URL ??
        // A phone calls a desktop by its Tailscale name. What it creates here
        // still belongs to this desktop.
        tailnet()?.origin() ??
        (hostHeader ? `http://${hostHeader}` : ""),
      allowedAccounts: (process.env.ISSUEYARD_ALLOWED_ACCOUNTS ?? "")
        .split(",")
        .map((address) => address.trim().toLowerCase())
        .filter(Boolean),
      now: () => new Date(),
      ids: admin.randomIds,
    };
  }

  /**
   * `indexChanges`: one batch per wake-up of the index, with the changes after
   * the cursor that the caller can still read. Recheck after each wake-up.
   */
  changes(
    request: unknown,
    workspaceId: string,
    cursor: string | null,
    primaryDriveId?: string,
  ): AsyncIterableIterator<unknown> {
    // The headers object belongs to the connection: graphql-ws builds it
    // once from the connection's params, and every subscription on that
    // connection receives the same one (14 §9: one per connection).
    const connection =
      (request as { headers?: object } | undefined)?.headers ??
      (request as object);
    const control: Control = { stopped: false, owned: false };
    const inner = this.changesOf(
      request,
      workspaceId,
      cursor,
      connection,
      control,
      primaryDriveId,
    );
    // A client's complete calls return() while the generator waits for the
    // next wake-up, and a generator's return() waits for that await to end,
    // up to five seconds. Freeing the slot and waking the loop here lets the
    // connection open its next subscription at once.
    const release = () => {
      control.stopped = true;
      if (control.owned) openChanges.delete(connection);
      control.owned = false;
      control.wake?.();
    };
    return {
      next: () => inner.next(),
      return: () => {
        release();
        return inner.return(undefined);
      },
      throw: (error?: unknown) => {
        release();
        return inner.throw(error);
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };
  }

  private async *changesOf(
    request: unknown,
    workspaceId: string,
    cursor: string | null,
    connection: object,
    control: Control,
    primaryDriveId?: string,
  ) {
    if (openChanges.has(connection))
      fail(
        "LIMIT_EXCEEDED",
        "This connection already has an indexChanges subscription.",
        { argument: "indexChanges", limit: 1 },
      );
    openChanges.add(connection);
    control.owned = true;
    const stop = onIndexChanged(() => control.wake?.());
    try {
      let scope = await this.scope(request, workspaceId, primaryDriveId, true);
      const db = this.index();
      let position = cursor ?? (await reads.newestCursor(db, scope));
      const running = () => !control.stopped;
      // A read can predate the subscription. Acknowledge the exact head we
      // will resume from, even if nothing else changes. A transport ACK
      // happens before this scope check and cannot close that gap.
      if (cursor === null && running())
        yield { indexChanges: { cursor: position, changes: [], reset: false } };
      while (running()) {
        const batch = await reads.changesAfter(db, scope, position);
        position = batch.cursor;
        if (batch.reset || batch.changes.length > 0)
          yield { indexChanges: batch };
        if (control.stopped) break;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 5_000);
          control.wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        if (running())
          scope = await this.scope(request, workspaceId, primaryDriveId);
      }
    } finally {
      stop();
      control.wake = undefined;
      if (control.owned) openChanges.delete(connection);
      control.owned = false;
    }
  }

  private icons?: DriveIcons;
  private routes: ScopedRouteHandle[] = [];

  /** The owner's model upgrades (15 "Upgrades and version skew"), from `onSetup`. */
  upgrades: ModelUpgrades | undefined;

  private nextPass?: Promise<OwnedWorkspace[]>;

  /**
   * The workspaces whose `switchboard.appKey` is this Switchboard's key. The
   * roster sync and the model upgrades both ask after one roster operation, so
   * callers share a pass until it starts to read. A later caller starts a new
   * one, because its change may have come after the reads.
   */
  ownedWorkspaces(): Promise<OwnedWorkspace[]> {
    return (this.nextPass ??= new Promise<void>((resolve) => {
      setImmediate(resolve);
    }).then(() => {
      this.nextPass = undefined;
      return this.readOwnedWorkspaces();
    }));
  }

  private async readOwnedWorkspaces(): Promise<OwnedWorkspace[]> {
    const host = hostIdentity(this.relationalDb);
    if (!host) return [];
    const rows = await this.index()
      .selectFrom("workspaces")
      .select(["id", "drive_id"])
      .execute();
    const owned: OwnedWorkspace[] = [];
    const listed = await workspacesByDrive(this.readClient);
    for (const row of rows) {
      try {
        const workspace = await verifiedWorkspace(
          { botRead: this.readClient, index: this.index() },
          host,
          row.id,
          row.drive_id,
          listed,
        );
        if (workspace) {
          owned.push(workspace);
          this.icons?.request(workspace.workspaceId, workspace.icon);
        }
      } catch (error) {
        console.warn(
          "Workspace " +
            row.id +
            " is awaiting a consistent drive and roster. Permission changes paused for this drive.",
          error,
        );
      }
    }
    return owned;
  }

  /** Starts the process's one roster sync job, when the tables exist. */
  private startRosterSync(): void {
    const tables = this.documentPermissionService;
    if (!tables || rosterSync?.tables === tables) return;
    // A restart in one process brings new tables; the old job stops.
    rosterSync?.job.stop();
    rosterSync?.unsubscribe();
    const read = this.readClient;
    const job = new RosterSync({
      tables,
      warn: (line) => console.warn(line),
      ownedWorkspaces: () => this.ownedWorkspaces(),
      operations: (rosterId) => readRosterOperations(read, rosterId),
    });
    rosterSync = {
      job,
      tables,
      unsubscribe: onRosterOperation(() => void job.request()),
    };
    job.start();
  }

  /** Starts this Switchboard's upgrade job; its first pass runs once it holds its identity. */
  private startUpgrades(): void {
    this.upgrades ??= new ModelUpgrades({
      store: async () =>
        hostIdentity(this.relationalDb) && sharingStarted()
          ? upgradeStore({
              botRead: this.readClient,
              write: this.reactorClient.write,
              index: this.index(),
              db: await sharing(),
            })
          : undefined,
      ownedWorkspaces: async () =>
        (await this.ownedWorkspaces()).map((owned) => ({
          workspaceId: owned.workspaceId,
          rosterIds: Object.values(owned.rosters),
        })),
      info: (line) => console.info(line),
      warn: (line) => console.warn(line),
    });
    this.upgrades.start();
  }

  private replicaSession?: AbortController;

  private startReplicas() {
    this.replicaSession?.abort();
    const session = new AbortController();
    this.replicaSession = session;
    const restore = async () => {
      if (session.signal.aborted) return;
      const identity = hostIdentity(this.relationalDb);
      if (identity?.address && sharingStarted()) {
        await restoreReplicas(
          {
            host: identity,
            caller: identity.address.toLowerCase(),
            url: process.env.ISSUEYARD_HOME_URL ?? "",
            index: this.index(),
            botRead: this.readClient,
            now: () => new Date(),
          },
          this,
          session.signal,
        );
      }
    };
    const tick = () => {
      if (session.signal.aborted) return;
      void restore()
        .catch(() =>
          console.warn("Replica recovery is waiting for the local registry."),
        )
        .finally(() => {
          if (!session.signal.aborted) timer = setTimeout(tick, 20000);
        });
    };
    let timer: ReturnType<typeof setTimeout>;
    session.signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        stopReplicas(this);
      },
      { once: true },
    );
    tick();
  }

  override onSetup(): Promise<void> {
    assertMinimumClientVersion();
    this.icons ??= new DriveIcons({
      botRead: this.readClient,
      write: this.reactorClient.write,
      index: () => this.index(),
      owner: () => hostIdentity(this.relationalDb)?.key,
    });
    this.startRosterSync();
    this.startUpgrades();
    watchSync(this);
    if (process.env.ISSUEYARD_DESKTOP !== "1") return Promise.resolve();
    this.startReplicas();
    const allowedOrigin = `http://127.0.0.1:${process.env.ISSUEYARD_CONNECT_PORT}`;
    this.routes.push(
      this.http.post(
        "bootstrap/claim",
        { auth: "renown", body: "none" },
        (request, ctx) =>
          handleClaim(request.headers.get("origin"), ctx.user, {
            dir: installDir(),
            allowedOrigin,
            admins: this.authorizationService.config.admins,
            now: () => new Date(),
            warn: (line) => console.warn(line),
          }),
      ),
    );
    const hostKey = {
      dir: installDir(),
      allowedOrigin,
      delegation: desktopDelegation(hostRenown()),
      warn: (line: string) => console.warn(line),
    };
    this.routes.push(
      this.http.get(
        "bootstrap/host-key",
        { auth: "renown", body: "none" },
        (request, ctx) =>
          handleHostKey(
            "status",
            request.headers.get("origin"),
            ctx.user,
            hostKey,
          ),
      ),
      this.http.post(
        "bootstrap/host-key",
        { auth: "renown", body: "none" },
        (request, ctx) =>
          handleHostKey(
            new URL(request.url).searchParams.has("restart")
              ? "restart"
              : "start",
            request.headers.get("origin"),
            ctx.user,
            hostKey,
          ),
      ),
    );
    const backup = {
      dir: installDir(),
      allowedOrigin,
      now: () => new Date(),
      warn: (line: string) => console.warn(line),
    };
    this.routes.push(
      this.http.get(
        "bootstrap/backup",
        { auth: "renown", body: "none" },
        (request, ctx) =>
          handleBackup(
            "status",
            request.headers.get("origin"),
            ctx.user,
            undefined,
            backup,
          ),
      ),
      this.http.post(
        "bootstrap/backup",
        { auth: "renown" },
        async (request, ctx) =>
          handleBackup(
            "request",
            request.headers.get("origin"),
            ctx.user,
            await request.json().catch(() => undefined),
            backup,
          ),
      ),
    );
    this.routes.push(
      this.http.nodeRoute({
        method: "GET",
        path: "bridge/issueyard-mcp.mjs",
        auth: "public",
        handler: (_req, res) => {
          let bundle: Buffer;
          try {
            bundle = readFileSync(bridgeBundle());
          } catch {
            res.writeHead(404, { "content-type": "text/plain" });
            res.end("This build carries no issueyard-mcp bundle.\n");
            return;
          }
          res.writeHead(200, { "content-type": "text/javascript" });
          res.end(bundle);
        },
      }),
      this.http.get(
        "bridge/tailnet",
        { auth: "renown", body: "none" },
        (_request, ctx) => ownerTailnet(ctx.user, (net) => net.status()),
      ),
      // Lets the owner's other devices sync with this one (15 "The phone app").
      this.http.post(
        "bridge/tailnet",
        { auth: "renown", body: "none" },
        (_request, ctx) => ownerTailnet(ctx.user, (net) => net.share()),
      ),
      this.http.nodeRoute({
        method: "GET",
        path: "bridge/setup.mjs",
        auth: "public",
        handler: (req, res) => {
          const client = new URL(req.url ?? "/", "http://x").searchParams.get(
            "client",
          );
          const script = setupScript(req.headers.host, client);
          res.writeHead(script.status, {
            "content-type":
              script.status === 200 ? "text/javascript" : "text/plain",
          });
          res.end(script.body);
        },
      }),
    );
    const restore = { ...backup, version: packageVersion() };
    this.routes.push(
      this.http.get(
        "bootstrap/restore",
        { auth: "renown", body: "none" },
        (request, ctx) =>
          handleRestore(
            "status",
            request.headers.get("origin"),
            ctx.user,
            undefined,
            restore,
          ),
      ),
      this.http.post(
        "bootstrap/restore",
        { auth: "renown" },
        async (request, ctx) =>
          handleRestore(
            "request",
            request.headers.get("origin"),
            ctx.user,
            await request.json().catch(() => undefined),
            restore,
          ),
      ),
    );
    return Promise.resolve();
  }

  override async onDisconnect(): Promise<void> {
    this.replicaSession?.abort();
    const closing: Promise<void>[] = [];
    if (this.icons) closing.push(this.icons.shutdown());
    this.icons = undefined;
    if (this.upgrades) closing.push(this.upgrades.shutdown());
    if (rosterSync && rosterSync.tables === this.documentPermissionService) {
      rosterSync.unsubscribe();
      closing.push(rosterSync.job.shutdown());
      rosterSync = undefined;
    }
    for (const route of this.routes.splice(0)) route.dispose();
    await Promise.all(closing);
  }
}
