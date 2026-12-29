import type {
  IRelationalDb,
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import { runRecovery } from "../shared/index.js";
import {
  documentViewReader,
  WorkspaceDirectory,
  workspaceMoving,
} from "../shared/index.js";
import { IssueIndex } from "../issue-index/index.js";
import type { DB as IndexDB } from "../issue-index/index.js";
import { up } from "./migrations.js";
import { Allocator } from "./processor.js";
import {
  readSnapshot,
  recoverIfLost,
  waitingAfterRotation,
  type DeletedKey,
} from "./recovery.js";
import type { AllocatorDB } from "./schema.js";
import { AllocatorService, REDISPATCH_AFTER_MS } from "./service.js";
import * as store from "./store.js";

const NAMESPACE = Allocator.getNamespace("");

/**
 * The handle and the service the factory opened, in module scope so the
 * index subgraph's mutations reach them in the same process (Q30).
 */
let opened:
  | Promise<{ db: IRelationalDb<AllocatorDB>; service: AllocatorService }>
  | undefined;
let sweepTimer: ReturnType<typeof setInterval> | undefined;
/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;

async function allocator() {
  if (!opened)
    throw new Error(
      "The allocator hasn't started on this Switchboard, so it can't reserve or look up numbers.",
    );
  return opened;
}

/** Reserves a project key in a workspace (02 "Functions other code calls"). */
export async function reserveKey(
  workspaceId: string,
  key: string,
  projectId: string,
): Promise<void> {
  const { db } = await allocator();
  await store.reserveKey(db, workspaceId, key, projectId, new Date());
}

export async function releaseKey(
  workspaceId: string,
  projectId: string,
): Promise<void> {
  const { db } = await allocator();
  await store.releaseKey(db, workspaceId, projectId);
}

export async function reserveSlug(
  slug: string,
  workspaceId: string,
): Promise<void> {
  const { db } = await allocator();
  await store.reserveSlug(db, slug, workspaceId, new Date());
}

export async function dropSlug(
  slug: string,
  workspaceId: string,
): Promise<void> {
  const { db } = await allocator();
  await store.dropSlug(db, slug, workspaceId);
}

/** Starts the 30-day hold of a deleted workspace's slug, or of one it gave up. */
export async function releaseSlug(
  slug: string,
  workspaceId: string,
  now: Date = new Date(),
): Promise<void> {
  const { db } = await allocator();
  await store.releaseSlug(db, slug, workspaceId, now);
}

/** Whether a deleted workspace's slug is still held (18 `membershipStatus`). */
export async function slugHeld(
  workspaceId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const { db } = await allocator();
  return store.slugHeld(db, workspaceId, now);
}

export async function reserveNumbers(
  projectId: string,
  issueIds: readonly string[],
): Promise<number[]> {
  const { db } = await allocator();
  const taken = await store.reserveNumbers(db, projectId, issueIds, new Date());
  return taken.map((entry) => entry.number);
}

export async function lookupNumber(projectId: string, number: number) {
  const { db } = await allocator();
  return store.lookupNumber(db, projectId, number);
}

/** **Retry** on a project's "Numbers aren't being assigned" banner. */
export async function retryProject(projectId: string) {
  const { service } = await allocator();
  return service.sweep({ projectId, graceMs: 0 });
}

let hostModule: IProcessorHostModule | undefined;
// Multiple Switchboards can be active in one process. Answer discovery with
// the signer for the database serving the request, even after another starts.
const hosts = new WeakMap<object, IProcessorHostModule>();

/**
 * This Switchboard's own key and address (`module.host`), the identity the
 * bot signs with: `createWorkspace` records it in `workspace.switchboard`.
 */
export function hostIdentity(
  database?: object,
): { key: string; address: string | null } | undefined {
  // Read at call time: the host signs in after the factory is built.
  const host = (database ? hosts.get(database) : hostModule)?.host;
  return host ? { key: host.key, address: host.address } : undefined;
}

/** Whether the allocator runs in this process; false on a Switchboard without it. */
export function allocatorStarted(): boolean {
  return opened !== undefined;
}

/** This Switchboard's `issue_keys` rows of deleted issues, when the index has them. */
async function deletedKeys(
  module: IProcessorHostModule,
): Promise<DeletedKey[]> {
  try {
    const index = await module.relationalDb.createNamespace<IndexDB>(
      IssueIndex.getNamespace(""),
    );
    const rows = await index
      .selectFrom("issue_keys")
      .select(["project_id", "number", "issue_id", "assigned_at"])
      .where("state", "=", "DELETED")
      .execute();
    return rows.map((row) => ({
      projectId: row.project_id,
      number: row.number,
      issueId: row.issue_id,
      assignedAt: new Date(row.assigned_at as unknown as string),
    }));
  } catch {
    return [];
  }
}

/**
 * Gives the issues of this Switchboard's workspaces that waited through a
 * move their numbers: nothing took one while the workspace was frozen. With
 * `rebuild`, the tables are rebuilt from the documents first, as the new
 * owner does at step 7 of the move (02).
 */
export async function numberWaitingIssues(
  options: { rebuild?: boolean } = {},
): Promise<void> {
  const { db, service } = await allocator();
  const hostKey = hostModule?.host?.key;
  if (!hostModule || !hostKey)
    throw new Error("This Switchboard isn't signed in, so it can't number.");
  const module = hostModule;
  const snapshot = await runRecovery(() =>
    readSnapshot(module.read, hostKey, () => deletedKeys(module)),
  );
  if (options.rebuild)
    await service.dispatchRepairs(
      await store.rebuild(db, snapshot, new Date()),
    );
  await service.numberWaiting(
    snapshot.issues.filter((issue) => issue.number === null),
  );
}

/** Step 8 of the move: the desktop's allocator rows of a workspace the cloud owns now. */
export async function forgetAllocations(
  workspaceId: string,
  projectIds: string[],
  slug: string,
): Promise<void> {
  if (!allocatorStarted()) return;
  const { db } = await allocator();
  await store.forgetWorkspace(db, workspaceId, projectIds, slug);
}

/** Numbers and floors of these projects that no operation shows yet; the move waits for 0 (02 "Moving a workspace"). */
export async function undispatchedAllocations(
  projectIds: string[],
): Promise<number> {
  if (!allocatorStarted()) return 0;
  return store.undispatchedCount((await allocator()).db, projectIds);
}

export const allocatorFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  const directory = new WorkspaceDirectory(documentViewReader(module));
  hostModule = module;
  hosts.set(module.relationalDb, module);
  if (openedFor !== module.relationalDb) {
    openedFor = module.relationalDb;
    opened = undefined;
    clearInterval(sweepTimer);
    sweepTimer = undefined;
  }
  opened ??= (async () => {
    const db =
      await module.relationalDb.createNamespace<AllocatorDB>(NAMESPACE);
    const service = new AllocatorService(db, module.dispatch, {
      get hostKey() {
        return module.host?.key;
      },
      waitingAfterRotation: async (workspaceId) => {
        directory.invalidate(workspaceId);
        const hostKey = module.host?.key;
        if (!hostKey) return [];
        return runRecovery(() =>
          waitingAfterRotation(module.read, hostKey, workspaceId),
        );
      },
      botKeysOfProject: (projectId) => directory.botKeysOfProject(projectId),
      moving: async (projectId) => {
        const workspaceId = await directory.workspaceOfProject(projectId);
        return !!workspaceId && workspaceMoving(workspaceId);
      },
      read: documentViewReader(module),
    });
    // Before any operation is handled: a lost table would otherwise give a
    // new issue a number another issue carries (02 "Recovery").
    const hostKey = module.host?.key;
    await up(db);
    if (hostKey) {
      const repairs = await runRecovery(() =>
        recoverIfLost(db, module.read, hostKey, () => deletedKeys(module)),
      ).catch((error: unknown) => {
        console.warn(`Allocator recovery failed: ${String(error)}`);
        return null;
      });
      if (repairs) await service.dispatchRepairs(repairs);
    }
    return { db, service };
  })();
  const opening = opened;
  opening.catch(() => undefined);

  return async (driveHeader: PHDocumentHeader) => {
    const { db, service } = await opening;
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: [
        "issueyard/workspace",
        "issueyard/project",
        "issueyard/issue",
        "issueyard/plan",
      ],
      scope: ["global", "document"],
    };
    const processor = new Allocator(NAMESPACE, filter, db, driveHeader.id);
    processor.service = service;
    // One timer per process, started after the tables exist (02 "Processor
    // instances": routes and timers once per process).
    if (!sweepTimer) {
      let running = false;
      sweepTimer = setInterval(() => {
        if (running) return;
        running = true;
        void service.sweep().finally(() => {
          running = false;
        });
      }, REDISPATCH_AFTER_MS);
    }
    sweepTimer.unref();
    return [
      {
        processor,
        filter,
        startFrom: "beginning",
        replayState: "latest",
        id: "allocator",
      },
    ];
  };
};
