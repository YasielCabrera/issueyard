/**
 * An `AutomationService` over an index and documents that hold nothing. Each
 * test passes the lookups and documents its job reads.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action } from "document-model";
import { afterEach } from "vitest";
import { up } from "../../../processors/automation/processor.js";
import {
  AutomationService,
  type AutomationDB,
  type Documents,
  type IndexLookups,
} from "../../../processors/automation/service.js";
import type {
  Clock,
  TemplateVersions,
} from "../../../processors/shared/index.js";
import { ROSTERS } from "./documents.js";
import { BOT_ADDRESS, BOT_KEY } from "./fixtures.js";

export type Sent = Action & {
  documentId: string;
  input: Record<string, unknown>;
};

let db: IRelationalDb | undefined;

/** Closes the test's database; the next service opens a fresh one. */
export async function closeDb() {
  await db?.destroy();
  db = undefined;
}

afterEach(closeDb);

/** The test's database, closed after the test. */
export const testDb = () => (db ??= createTestRelationalDb());

const none = () => Promise.resolve([]);
const missing = () => Promise.resolve(undefined);

/** Two services of one test share its database, and `sent` when it is passed. */
export async function automationService(
  options: {
    sent?: Sent[];
    hostKey?: string;
    lookups?: Partial<IndexLookups>;
    documents?: Partial<Documents>;
    clock?: Clock;
    templates?: TemplateVersions;
  } = {},
) {
  const { sent = [], hostKey = BOT_KEY } = options;
  const store = await testDb().createNamespace<AutomationDB>("Automation");
  await up(store);
  const service = new AutomationService(
    store,
    {
      execute: (documentId, _branch, actions) => {
        for (const action of actions)
          sent.push({ ...action, documentId } as Sent);
        return Promise.resolve();
      },
    },
    {
      hostKey,
      workspaceOfProject: () => Promise.resolve("w1"),
      info: () =>
        Promise.resolve({
          bot: { current: BOT_KEY, former: [] },
          botAddresses: [BOT_ADDRESS.toLowerCase()],
          rosters: ROSTERS,
          agentKeys: [],
        }),
    },
    {
      issuesInStatus: none,
      issuesWithLabel: none,
      relationsTo: none,
      childrenOf: none,
      archiveCandidates: none,
      issuesInCycle: none,
      issuesInInitiative: none,
      ...options.lookups,
    },
    {
      project: missing,
      parentOf: missing,
      lastParentChange: missing,
      agentWasSet: () => Promise.resolve(false),
      ...options.documents,
    },
    options.clock,
    options.templates,
  );
  return { sent, service, store };
}
