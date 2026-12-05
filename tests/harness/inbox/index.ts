/**
 * A notifier beside a `ticket-index` on one test database, fed the same
 * operations as `tests/harness/operations` builds, for the inbox's api tests.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { OperationWithContext } from "document-model";
import { NotifierEngine } from "../../../processors/notifier/engine.js";
import { up } from "../../../processors/notifier/migrations.js";
import {
  startNotifierStore,
  stopNotifierStore,
} from "../../../processors/notifier/api.js";
import type { DB as NotifierDB } from "../../../processors/notifier/schema.js";
import type { StoredDocument } from "../../../processors/shared/index.js";
import { TicketIndex } from "../../../processors/ticket-index/processor.js";
import type { DB as IndexDB } from "../../../processors/ticket-index/schema.js";
import { TestClock } from "../clock/index.js";
import { ROSTERS, documents, type Docs } from "../operations/documents.js";
import { ALICE, BOT_KEY } from "../operations/fixtures.js";

export const BOB = "0x00000000000000000000000000000000000000b2";
export const BOB_KEY = "did:key:bob";
export const CAROL = "0x00000000000000000000000000000000000000c3";

export const profile = (address: string, handle: string) => ({
  id: handle,
  address,
  handle,
  displayName: handle,
  avatarUrl: null,
  githubLogin: null,
  githubUserId: null,
  autoWatch: null,
  joinedAt: "2026-01-01T00:00:00.000Z",
});

export type InboxWorld = Awaited<ReturnType<typeof inboxWorld>>;

export async function inboxWorld(
  options: { autoWatch?: boolean; docs?: Docs } = {},
) {
  const db: IRelationalDb = createTestRelationalDb();
  const docs = options.docs ?? documents();
  docs.workspace.members.push(profile(BOB, "bob"), profile(CAROL, "carol"));
  docs.workspace.settings.autoWatch = options.autoWatch ?? true;
  const rosterMembers: Record<string, string[]> = {
    [ROSTERS.owners]: [ALICE],
    [ROSTERS.admins]: [],
    [ROSTERS.members]: [BOB, CAROL],
    [ROSTERS.guests]: [],
    [ROSTERS.bots]: [],
  };
  const indexStore = await db.createNamespace<IndexDB>("TicketIndex");
  const index = new TicketIndex(
    "TicketIndex",
    {},
    indexStore,
    "d",
    docs.resolver,
  );
  await index.initAndUpgrade();
  const store = await db.createNamespace<NotifierDB>("Notifier");
  await up(store);
  const clock = new TestClock("2026-01-02T00:00:00.000Z");
  const read = (id: string): StoredDocument | undefined => {
    if (id === docs.workspaceId)
      return {
        header: { id, documentType: "ticket-landia/workspace" },
        state: { global: structuredClone(docs.workspace) },
      };
    if (docs.projects.has(id))
      return {
        header: { id, documentType: "ticket-landia/project" },
        state: { global: structuredClone(docs.projects.get(id)) },
      };
    if (id in rosterMembers)
      return {
        header: { id, documentType: "powerhouse/reactor-group" },
        state: { global: { members: rosterMembers[id] } },
      };
    const ticket = docs.tickets.get(id);
    if (ticket)
      return {
        header: { id, documentType: "ticket-landia/ticket" },
        state: { global: structuredClone(ticket) },
      };
    return undefined;
  };
  const engine = new NotifierEngine(
    store,
    {
      read: (id) => Promise.resolve(read(id)),
      driveOf: (id) => docs.resolver.driveOf(id),
    },
    clock,
    () => BOT_KEY,
  );
  startNotifierStore(store, engine, clock);
  return {
    db,
    docs,
    clock,
    engine,
    indexStore,
    store,
    rosterMembers,
    read,
    /** Delivers operations to the index and then the notifier. */
    async deliver(...operations: OperationWithContext[]) {
      for (const operation of operations) {
        await index.onOperations([operation]);
        await engine.onOperations([operation]);
      }
    },
    rows: () =>
      store
        .selectFrom("notifications")
        .selectAll()
        .orderBy("created_at")
        .execute(),
    async close() {
      stopNotifierStore();
      await db.destroy();
    },
  };
}
