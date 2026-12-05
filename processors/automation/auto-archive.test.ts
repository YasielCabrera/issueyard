// 05 "Archive": the daily timer of the automation job archives a ticket
// that has been in a closed status for its project's days, counted from the
// later of entering the status and its last RESTORE. The index and the
// automation service share one store, as they do in a Switchboard, and the
// test clock stands in for the days.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action } from "document-model";
import { afterEach, describe, expect, it } from "vitest";
import { TestClock } from "../../tests/harness/clock/index.js";
import {
  documents,
  ROSTERS,
} from "../../tests/harness/operations/documents.js";
import {
  BOT_ADDRESS,
  BOT_KEY,
} from "../../tests/harness/operations/fixtures.js";
import {
  archiveCandidates,
  TicketIndex,
  type DB,
} from "../ticket-index/index.js";
import { up } from "./processor.js";
import {
  AutomationService,
  FIRST_ARCHIVE_DELAY_MS,
  type AutomationDB,
} from "./service.js";

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse("2026-03-02T09:00:00.000Z");
const day = (n: number) => new Date(START + n * DAY).toISOString();

let db: IRelationalDb | undefined;
let stop: (() => void) | undefined;

afterEach(async () => {
  stop?.();
  stop = undefined;
  await db?.destroy();
  db = undefined;
});

async function world() {
  db = createTestRelationalDb();
  const store = await db.createNamespace<DB>(TicketIndex.getNamespace(""));
  const docs = documents();
  const index = new TicketIndex(
    TicketIndex.getNamespace(""),
    {},
    store,
    "drive-w1",
    docs.resolver,
  );
  await index.initAndUpgrade();
  const automationStore = await db.createNamespace<AutomationDB>("Automation");
  await up(automationStore);
  const clock = new TestClock(START);
  const sent: { ticketId: string; action: Action }[] = [];
  const service = new AutomationService(
    automationStore,
    {
      execute: (ticketId: string, _branch: string, actions: Action[]) => {
        for (const action of actions) sent.push({ ticketId, action });
        return Promise.resolve();
      },
    },
    {
      hostKey: BOT_KEY,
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
      ticketsInStatus: () => Promise.resolve([]),
      ticketsWithLabel: () => Promise.resolve([]),
      relationsTo: () => Promise.resolve([]),
      childrenOf: () => Promise.resolve([]),
      archiveCandidates: () => archiveCandidates(store),
      ticketsInCycle: () => Promise.resolve([]),
      ticketsInInitiative: () => Promise.resolve([]),
    },
    {
      // The project's defaults (03 "Project"): 28 days done, 7 canceled.
      project: () =>
        Promise.resolve({
          statuses: [],
          deletedStatuses: [],
          autoArchive: { completedDays: 28, canceledDays: 7 },
        }),
      parentOf: () => Promise.resolve(undefined),
      lastParentChange: () => Promise.resolve(undefined),
      agentWasSet: () => Promise.resolve(false),
    },
    clock,
  );
  await index.onOperations([
    docs.initWorkspace(),
    docs.initProject("p1", "TL"),
    docs.initTicket("t1", "p1", { at: day(-3) }),
    docs.initTicket("t2", "p1", { at: day(-3) }),
  ]);
  /** The bot's ARCHIVE reaching the index, as its delivery would. */
  const deliverArchives = async () => {
    for (const { ticketId, action } of sent.splice(0)) {
      expect(action).toMatchObject({
        type: "ARCHIVE",
        input: { reason: "AUTO_ARCHIVE" },
      });
      await index.onOperations([
        docs.ticketOp(
          ticketId,
          "ARCHIVE",
          (s) => (s.archivedAt = clock.iso()),
          {
            input: action.input,
            signer: { address: BOT_ADDRESS, appKey: BOT_KEY },
            at: clock.iso(),
          },
        ),
      ]);
    }
  };
  /** Moves the clock a day at a time, letting the timer run each morning. */
  const passDays = async (days: number) => {
    const archived: string[] = [];
    for (let n = 0; n < days; n += 1) {
      clock.advance(DAY);
      // The timer's run is async; let it finish before the next morning.
      await new Promise((resolve) => setTimeout(resolve, 20));
      archived.push(...sent.map((s) => s.ticketId));
      await deliverArchives();
    }
    return archived;
  };
  return { docs, index, service, clock, sent, passDays };
}

describe("auto-archive", () => {
  // AC 05-18
  it("archives a ticket 28 days into Done, and a restored one only 28 days after the restore", async () => {
    const { docs, index, service, clock, passDays } = await world();
    await index.onOperations([
      docs.ticketOp("t1", "SET_STATUS", (s) => (s.statusId = "done"), {
        at: day(0),
      }),
    ]);
    stop = service.startDailyJobs();
    clock.advance(FIRST_ARCHIVE_DELAY_MS);
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Days 1 to 27 in Done: nothing.
    expect(await passDays(27)).toEqual([]);
    // The 28th morning: archived once, and only t1, which is the one done.
    expect(await passDays(1)).toEqual(["t1"]);
    expect(await passDays(3)).toEqual([]);

    // Restored on day 31, still in Done: not archived the next morning, nor
    // on day 58 counted from Done, but 28 days after the restore.
    const restoredAt = clock.iso();
    await index.onOperations([
      docs.ticketOp("t1", "RESTORE", (s) => (s.archivedAt = null), {
        at: restoredAt,
      }),
    ]);
    expect(await passDays(27)).toEqual([]);
    expect(await passDays(1)).toEqual(["t1"]);
  });

  // AC 05-18
  it("archives a canceled ticket after 7 days and never an open one", async () => {
    const { docs, index, service, clock } = await world();
    await index.onOperations([
      docs.ticketOp("t1", "SET_STATUS", (s) => (s.statusId = "canceled"), {
        at: day(0),
      }),
    ]);
    clock.set(START + 6 * DAY);
    expect(await service.autoArchive()).toEqual([]);
    clock.set(START + 7 * DAY);
    expect(await service.autoArchive()).toEqual(["t1"]);
    // A second run on the same day dispatches nothing new.
    expect(await service.autoArchive()).toEqual([]);
    clock.set(START + 400 * DAY);
    expect(await service.autoArchive()).not.toContain("t2");
  });
});
