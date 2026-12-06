import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action, OperationWithContext } from "document-model";
import { afterEach, describe, expect, it } from "vitest";
import { agentGatewayFactoryBuilder } from "../../processors/agent-gateway/index.js";
import { allocatorFactoryBuilder } from "../../processors/allocator/index.js";
import { up as allocatorUp } from "../../processors/allocator/migrations.js";
import type { AllocatorDB } from "../../processors/allocator/schema.js";
import { AllocatorService } from "../../processors/allocator/service.js";
import { automationFactoryBuilder } from "../../processors/automation/index.js";
import { githubSyncFactoryBuilder } from "../../processors/github-sync/index.js";
import { notifierFactoryBuilder } from "../../processors/notifier/index.js";
import { sharingFactoryBuilder } from "../../processors/sharing/index.js";
import { processorFactoryBuilders } from "../../processors/switchboard.js";
import {
  TicketIndex,
  ticketIndexFactoryBuilder,
} from "../../processors/ticket-index/index.js";
import { TABLES } from "../../processors/ticket-index/migrations.js";
import type { DB } from "../../processors/ticket-index/schema.js";
import { documents } from "../harness/operations/documents.js";
import { BOT_KEY } from "../harness/operations/fixtures.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const REPO = join(import.meta.dirname, "../..");

/** The host module a factory receives, with nothing to read and no writes. */
function hostModule(relationalDb: IRelationalDb) {
  return {
    relationalDb,
    processorApp: "switchboard",
    dispatch: { execute: () => Promise.resolve({ id: "", status: "" }) },
    getReadModel: () => ({
      get: () => Promise.reject(new Error("none")),
      getIncoming: () => Promise.resolve({ results: [] }),
    }),
    host: { key: BOT_KEY, address: null, requiresPerson: false },
  } as never;
}

describe("processors", () => {
  // AC 02-2
  it("register with the startFrom and replayState of 02, and a replay adds no row", async () => {
    db = createTestRelationalDb();
    expect(processorFactoryBuilders).toEqual([
      ticketIndexFactoryBuilder,
      allocatorFactoryBuilder,
      automationFactoryBuilder,
      agentGatewayFactoryBuilder,
      githubSyncFactoryBuilder,
      notifierFactoryBuilder,
      sharingFactoryBuilder,
    ]);
    const records = [];
    for (const builder of processorFactoryBuilders) {
      const factory = await builder(hostModule(db));
      records.push(
        ...(await factory({ id: "drive-1" } as never, "switchboard")),
      );
    }
    expect(
      records.map(({ id, startFrom, replayState }) => ({
        id,
        startFrom,
        replayState,
      })),
    ).toEqual([
      { id: "ticket-index", startFrom: "beginning", replayState: "exact" },
      { id: "allocator", startFrom: "beginning", replayState: "latest" },
      { id: "automation", startFrom: "current", replayState: "latest" },
      { id: "agent-gateway", startFrom: "current", replayState: "latest" },
      { id: "github-sync", startFrom: "current", replayState: "latest" },
      { id: "notifier", startFrom: "current", replayState: "exact" },
    ]);
    const manifest = JSON.parse(
      readFileSync(join(REPO, "powerhouse.manifest.json"), "utf8"),
    ) as {
      processors: { id: string }[];
    };
    expect(manifest.processors.map((p) => p.id).sort()).toEqual([
      "agent-gateway",
      "allocator",
      "automation",
      "github-sync",
      "notifier",
      "sharing",
      "ticket-index",
    ]);

    // A code change in Vetra drops the cursors and replays every operation.
    const docs = documents();
    const index = records[0].processor as TicketIndex;
    const history = [
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
      docs.initTicket("t1", "p1"),
      docs.ticketOp("t1", "SET_TITLE", (s) => (s.title = "Renamed")),
      docs.assignNumber("t1", 1),
    ];
    const count = async () => {
      const store = await db!.createNamespace<DB>(TicketIndex.getNamespace(""));
      const counts: Record<string, number> = {};
      for (const table of TABLES.filter(
        (t) => t !== "index_changes" && t !== "index_errors",
      ))
        counts[table] = Number(
          (
            await store
              .selectFrom(table)
              .select((eb) => eb.fn.countAll<number>().as("n"))
              .executeTakeFirstOrThrow()
          ).n,
        );
      return counts;
    };
    await index.onOperations(history);
    const once = await count();
    await index.onOperations(history);
    expect(await count()).toEqual(once);
    expect(once.tickets).toBe(1);
  });

  // AC 02-10
  it("turns one ticket creation on a Switchboard with three drives into one row per table and one ASSIGN_NUMBER", async () => {
    db = createTestRelationalDb();
    const docs = documents();
    const indexStore = await db.createNamespace<DB>(
      TicketIndex.getNamespace(""),
    );
    const indexes = ["d1", "d2", "d3"].map(
      (drive) =>
        new TicketIndex(
          TicketIndex.getNamespace(""),
          {},
          indexStore,
          drive,
          docs.resolver,
        ),
    );
    await indexes[0].initAndUpgrade();
    const allocatorStore = await db.createNamespace<AllocatorDB>("Allocator");
    await allocatorUp(allocatorStore);
    const dispatched: Action[] = [];
    const allocators = [0, 1, 2].map(
      () =>
        new AllocatorService(
          allocatorStore,
          {
            execute: (_id, _b, actions) => (
              dispatched.push(...actions),
              Promise.resolve()
            ),
          },
          {
            hostKey: BOT_KEY,
            botKeysOfProject: () =>
              Promise.resolve({ current: BOT_KEY, former: [] }),
          },
        ),
    );
    const deliver = async (entries: OperationWithContext[]) => {
      for (const processor of [...indexes, ...allocators])
        await processor.onOperations(entries);
    };
    await deliver([docs.initWorkspace(), docs.initProject("p1", "TL")]);
    await deliver([docs.initTicket("t1", "p1")]);
    const assigned = dispatched.filter(
      (action) => action.type === "ASSIGN_NUMBER",
    );
    expect(assigned).toHaveLength(1);
    await deliver([
      docs.assignNumber("t1", (assigned[0].input as { number: number }).number),
    ]);
    for (const table of [
      "tickets",
      "ticket_keys",
      "ticket_search_text",
      "status_history",
    ] as const)
      expect(
        Number(
          (
            await indexStore
              .selectFrom(table)
              .select((eb) => eb.fn.countAll<number>().as("n"))
              .executeTakeFirstOrThrow()
          ).n,
        ),
        table,
      ).toBe(1);
    expect(
      dispatched.filter((action) => action.type === "ASSIGN_NUMBER"),
    ).toHaveLength(1);
  });

  // AC 18-2, AC 03-4
  it("lets the subgraph read only the tables of 03, through the relational database", () => {
    const spec = readFileSync(
      join(REPO, "docs/specs/03-domain-model.md"),
      "utf8",
    );
    const listed = new Set(
      [...spec.matchAll(/^\| `([a-z_]+)` \| /gm)].map((match) => match[1]),
    );
    const read = new Set<string>();
    const resolverFiles = readdirSync(join(REPO, "subgraphs/ticket-landia"))
      .filter((file) => file.endsWith(".ts") && !/\.test\.ts$/.test(file))
      .sort();
    expect(resolverFiles).toEqual(
      expect.arrayContaining(["reads.ts", "index.ts"]),
    );
    for (const file of resolverFiles) {
      const source = readFileSync(
        join(REPO, "subgraphs/ticket-landia", file),
        "utf8",
      );
      for (const match of source.matchAll(
        /(?:selectFrom|innerJoin|leftJoin)\(\s*"([a-z_]+)(?: as [a-z_]+)?"/g,
      ))
        read.add(match[1]);
    }
    expect(read.size).toBeGreaterThan(5);
    expect([...read].filter((table) => !listed.has(table))).toEqual([]);
    // No resolver writes a table: only processors and their modules do. The
    // move's step 5 import and step 8 cleanup (02 "Moving a workspace to a
    // cloud home") are modules that write other processors' tables, not resolvers.
    const moveModules = ["move-forget.ts", "move-transfer.ts"];
    for (const file of resolverFiles.filter((f) => !moveModules.includes(f))) {
      const source = readFileSync(
        join(REPO, "subgraphs/ticket-landia", file),
        "utf8",
      );
      expect(source, file).not.toMatch(/insertInto|updateTable|deleteFrom/);
    }
  });
});
