/**
 * The github-sync factory (02 "Processor instances", 08 "Schedule"). Its
 * outer function opens the store, the token sources and the service once
 * per process, registers the routes, rebuilds lost tables from documents,
 * and starts the poll loop. The functions below it are what the index
 * subgraph calls for the three GitHub mutations.
 */
import type {
  IProcessorHostModule,
  IRelationalDb,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { Action, PHDocument, PHDocumentHeader } from "document-model";
import { reserveNumbers } from "../allocator/index.js";
import { setGitHubPushQueue, suppressPr } from "../automation/index.js";
import {
  documentViewReader,
  documentsOfType,
  runRecovery,
  systemClock,
} from "../shared/index.js";
import { indexLookups } from "../issue-index/index.js";
import { tableRateLimits } from "./client.js";
import { appClientId, isDesktop } from "./config.js";
import {
  addGitHubConnection as addConnection,
  removeGitHubConnection as removeConnection,
  setMemberGitHub as setMember,
  type ConnectionInfo,
  type Dispatch,
} from "./connections.js";
import { lookup } from "node:dns/promises";
import type { HostResolver } from "./hosts.js";
import { logGitHub } from "./log.js";
import { up } from "./migrations.js";
import { GithubSync } from "./processor.js";
import { registerRoutes } from "./routes.js";
import { registerWebhooks } from "./webhooks.js";
import type { GithubSyncDB } from "./schema.js";
import { GithubSyncService, type Role, type ServicePorts } from "./service.js";
import { TokenSources, execFileText, type ExecFile } from "./sources.js";
import { TokenStore } from "./store.js";
import type { SyncedField } from "./push.js";

const NAMESPACE = GithubSync.getNamespace("");

/**
 * A test of an in-process Switchboard points the client, the host check
 * and the GitHub CLI at the recorded GitHub double through this hook
 * (tests/harness/github). Production never sets it.
 */
const DOUBLE_HOOK = Symbol.for("issueyard.github-double");
type DoubleHook = {
  fetch?: typeof fetch;
  exec?: ExecFile;
  resolveHost?: HostResolver;
  clientId?: string;
};
const hook = () =>
  (globalThis as Record<symbol, DoubleHook | undefined>)[DOUBLE_HOOK];

let openedFor: unknown;
let opened:
  | Promise<{ service: GithubSyncService; db: IRelationalDb<GithubSyncDB> }>
  | undefined;
let stopLoop: (() => void) | undefined;
/** Live processor instances; the loop stops with the last one (a host shutting down). */
let live = 0;

type Job = { status?: string; result?: { actions?: { kind?: string }[] } };

function portsOf(
  module: IProcessorHostModule,
  store: TokenStore,
): ServicePorts {
  const read = documentViewReader(module);
  const clientId = () => hook()?.clientId ?? appClientId();
  const resolveHost: HostResolver = (host) =>
    hook()?.resolveHost?.(host) ??
    lookup(host, { all: true }).then((rows) => rows.map((row) => row.address));
  const sources = new TokenSources(store, {
    clock: systemClock,
    clientId,
    exec: (file, args) => (hook()?.exec ?? execFileText)(file, args),
    http: {
      fetch: (input, init) => (hook()?.fetch ?? globalThis.fetch)(input, init),
      resolveHost,
      rates: tableRateLimits(store.db),
    },
  });
  return {
    clock: systemClock,
    read,
    sources,
    hostKey: () => module.host?.key,
    async driveOf(id) {
      const indexer = module.getReadModel<{
        getIncoming(
          id: string,
          types: string[],
        ): Promise<{ results: { sourceId: string }[]; nextCursor?: string }>;
      }>("document-indexer");
      const page = await indexer.getIncoming(id, ["child", "drive/child"]);
      const parents = new Set(page.results.map((edge) => edge.sourceId));
      if (!page.nextCursor && parents.size === 1)
        return page.results[0].sourceId;
      return undefined;
    },
    async execute(documentId, actions) {
      const { id } = await module.dispatch.execute(documentId, "main", actions);
      const job = (await module.read.waitForJob(id)) as unknown as Job;
      if (job.status === "FAILED") return false;
      return (job.result?.actions ?? []).every(
        (action) => action.kind === "applied",
      );
    },
    async createInDrive(driveId, document) {
      try {
        await module.dispatch.createInDrive(driveId, document);
      } catch (error) {
        // A crash between creating the document and linking it: the
        // document exists, and the next run completes it.
        if (!/exist/i.test(String(error))) throw error;
      }
    },
    reserveNumbers,
    async sortKeys(projectId, statusId) {
      return (await indexLookups.issuesInStatus(projectId, statusId)).map(
        (row) => row.sort_key,
      );
    },
    async attachmentFragments(ids) {
      const rows = await store.db
        .selectFrom("attachment_links")
        .select(["id", "markdown"])
        .where("id", "in", ids)
        .execute();
      return new Map(rows.map((row) => [row.id, row.markdown]));
    },
    issueByKey: (workspaceId, projectKey, number) =>
      indexLookups.issueByKey(workspaceId, projectKey, number),
    issuesWithLink: (kind, key) => indexLookups.issuesWithLink(kind, key),
    openPullLinks: (workspaceId) => indexLookups.openPullLinks(workspaceId),
    suppressPr,
    workspaces: () => documentsOfType(module.read, "issueyard/workspace"),
    issues: () => documentsOfType(module.read, "issueyard/issue"),
    projects: () => documentsOfType(module.read, "issueyard/project"),
  };
}

export const githubSyncFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  if (openedFor !== module.relationalDb) {
    openedFor = module.relationalDb;
    opened = undefined;
    live = 0;
    stopLoop?.();
    stopLoop = undefined;
  }
  opened ??= (async () => {
    const db =
      await module.relationalDb.createNamespace<GithubSyncDB>(NAMESPACE);
    await up(db);
    const store = new TokenStore(
      db,
      systemClock,
      (host) =>
        hook()?.resolveHost?.(host) ??
        lookup(host, { all: true }).then((rows) =>
          rows.map((row) => row.address),
        ),
    );
    const service = new GithubSyncService(
      db,
      portsOf(module, store),
      () => hook()?.clientId ?? appClientId(),
    );
    if (module.http) {
      registerRoutes(module.http, () => githubSync());
      if (!isDesktop())
        service.webhooks = await registerWebhooks(module.http, () =>
          githubSync(),
        ).catch((error: unknown) => {
          logGitHub("webhooks_failed", { error: String(error) }, "warn");
          return undefined;
        });
    }
    setGitHubPushQueue((issueId, options) =>
      service.enqueuePush(issueId, {
        hold: options.hold as SyncedField[] | undefined,
      }),
    );
    if (module.host?.key) {
      const empty = !(await db
        .selectFrom("repository_bindings")
        .select("repository_id")
        .executeTakeFirst());
      if (empty)
        await runRecovery(() => service.recover()).catch((error: unknown) =>
          logGitHub("recovery_failed", { error: String(error) }, "warn"),
        );
      stopLoop = service.scheduler.start();
    }
    return { service, db };
  })();
  const opening = opened;
  opening.catch(() => undefined);

  return async (driveHeader: PHDocumentHeader) => {
    const { service, db } = await opening;
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: [
        "issueyard/project",
        "issueyard/issue",
        "issueyard/workspace",
      ],
      scope: ["global"],
    };
    const processor = new GithubSync(NAMESPACE, filter, db, driveHeader.id);
    processor.service = service;
    live += 1;
    processor.disconnected = () => {
      live -= 1;
      if (live === 0) {
        stopLoop?.();
        stopLoop = undefined;
      }
    };
    return [
      {
        processor,
        filter,
        startFrom: "current",
        replayState: "latest",
        id: "github-sync",
      },
    ];
  };
};

/** The service of this process; the index subgraph's GitHub mutations use it. */
export async function githubSync(): Promise<GithubSyncService> {
  if (!opened)
    throw new Error("github-sync hasn't started on this Switchboard.");
  return (await opened).service;
}

/** A Connect client queried the index, or an MCP request arrived: poll every 60 s (08 "Schedule"). */
export function noteGitHubActivity(workspaceId: string): void {
  void opened?.then(({ service }) =>
    service.scheduler.noteActivity(workspaceId),
  );
}

type MutationInput = { caller: string; role: Role; workspaceId: string };

export async function addGitHubConnection(
  dispatch: Dispatch,
  input: MutationInput & { id: string; grantId: string },
): Promise<ConnectionInfo> {
  return addConnection(await githubSync(), dispatch, input);
}

export async function removeGitHubConnection(
  dispatch: Dispatch,
  input: MutationInput & { id: string },
): Promise<boolean> {
  return removeConnection(await githubSync(), dispatch, input);
}

export async function setMemberGitHub(
  dispatch: Dispatch,
  input: MutationInput & {
    address?: string | null;
    connectionId?: string | null;
  },
): Promise<boolean> {
  return setMember(await githubSync(), dispatch, input);
}
