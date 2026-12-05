import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectV1 } from "../../document-models/project/index.js";
import { projectPolicy } from "../../document-models/project/policy.js";
import { TicketV1 } from "../../document-models/ticket/index.js";
import { ticketPolicy } from "../../document-models/ticket/policy.js";
import { forecast } from "../../packages/planning/src/forecast.js";
import { TicketIndex, type DB } from "../../processors/ticket-index/index.js";
import * as reads from "../../subgraphs/ticket-landia/reads.js";
import * as widgets from "../../subgraphs/ticket-landia/widgets.js";
import {
  ROSTERS,
  documents,
} from "../../tests/harness/operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  fixture as operation,
} from "../../tests/harness/operations/fixtures.js";
import { BURNUP_FIXTURES, seedBurnupFixtures } from "./burnup.js";
import type { SeedContext } from "./context.js";

let db: IRelationalDb | undefined;

vi.setConfig({ testTimeout: 120_000 });

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const auth = (policy: { grants: unknown[]; creator?: unknown }) => ({
  auth: { grants: policy.grants, creator: policy.creator ?? null },
});

type Applied = { state: { global: Record<string, unknown> } };
type Reduce = (document: never, action: never) => Applied;

describe("burn-up fixtures", () => {
  // AC 11-22
  it.each(BURNUP_FIXTURES.map((fixture) => [fixture.name, fixture] as const))(
    "forecast matches the hand-computed dates for %s",
    (_name, fixture) => {
      const result = forecast(fixture.days, {
        start: fixture.start,
        today: fixture.today,
        weeks: fixture.weeks,
      });
      expect(result.none).toBe(fixture.expected.none);
      expect(result.projected).toBe(fixture.expected.projected);
      expect(result.optimistic).toBe(fixture.expected.optimistic);
      expect(result.pessimistic).toBe(fixture.expected.pessimistic);
      expect(result.velocity).toBeCloseTo(fixture.expected.velocity, 9);
      expect(result.growth).toBeCloseTo(fixture.expected.growth, 9);
    },
  );

  // AC 11-22: the seed's own actions, through the real reducers and the real projection
  it("seeds the cycle fixture so the burnup query returns its expected dates", async () => {
    const fixture = BURNUP_FIXTURES.find(
      (row) => row.name === "cycle on its third day",
    )!;
    db = createTestRelationalDb();
    const store = await db.createNamespace<DB>(TicketIndex.getNamespace("s"));
    const docs = documents();
    const index = new TicketIndex(
      TicketIndex.getNamespace("s"),
      {},
      store,
      "s",
      {
        driveOf: () => Promise.resolve(docs.driveId),
        read: () => Promise.resolve(undefined),
      },
    );
    await index.initAndUpgrade();

    const delivered = [docs.initWorkspace()];
    const live = new Map<
      string,
      { type: string; reduce: Reduce; policy: object; document: Applied }
    >();
    const born = (
      id: string,
      type: string,
      reduce: Reduce,
      policy: object,
      document: Applied,
      initial: { type: string; input: unknown },
      at: string,
      signer?: { address: string; appKey: string },
    ) => {
      live.set(id, { type, reduce, policy, document });
      delivered.push(
        operation({
          documentId: id,
          documentType: type,
          type: initial.type,
          input: initial.input,
          at,
          signer,
          state: document.state.global,
          scopes: auth(policy as never),
        }),
      );
    };

    const project = ProjectV1.reducer(
      ProjectV1.utils.createDocument(),
      ProjectV1.actions.initProject({
        workspaceId: "w1",
        key: "TL",
        name: "Ticket Landia",
        restricted: false,
        ...(
          await import("../../document-models/project/defaults.js")
        ).projectDefaults((name) => `status-${name}`),
        at: "2026-01-01T00:00:00.000Z",
      }),
    ) as unknown as Applied;
    const statuses = project.state.global.statuses as {
      id: string;
      category: string;
    }[];
    born(
      "p1",
      "ticket-landia/project",
      ProjectV1.reducer,
      projectPolicy(ROSTERS, BOT_ADDRESS),
      project,
      { type: "INIT_PROJECT", input: {} },
      "2026-01-01T00:00:00.000Z",
    );

    const ticketIds: { id: string; projectId: string }[] = [];
    for (let n = 0; n < 12; n += 1) {
      const id = `t${n}`;
      const init = TicketV1.actions.initTicket({
        projectId: "p1",
        title: `Ticket ${n}`,
        description: "",
        revisionId: `r${n}`,
        statusId: statuses.find((s) => s.category === "UNSTARTED")!.id,
        sortKey: `a${n}`,
        priority: "NONE",
        source: "NATIVE",
        at: "2026-01-05T00:00:00.000Z",
      });
      born(
        id,
        "ticket-landia/ticket",
        TicketV1.reducer,
        ticketPolicy(ROSTERS, BOT_ADDRESS),
        TicketV1.reducer(TicketV1.utils.createDocument(), {
          ...init,
          context: {
            signer: {
              user: { address: ALICE, networkId: "eip155", chainId: 1 },
              app: { name: "t", key: ALICE_KEY },
              signatures: [],
            },
          },
        }),
        { type: "INIT_TICKET", input: init.input },
        "2026-01-05T00:00:00.000Z",
        { address: ALICE, appKey: ALICE_KEY },
      );
      ticketIds.push({ id, projectId: "p1" });
    }

    const ctx = {
      workspaceId: "w1",
      driveId: docs.driveId,
      projects: ["p1"],
      ticketIds,
      timeline: undefined,
      read: (id: string) =>
        Promise.resolve(live.get(id)!.document.state.global),
      reactor: (_query: string, variables: Record<string, unknown>) => {
        const entry = live.get(variables.id as string)!;
        for (const action of variables.actions as {
          type: string;
          input: unknown;
          timestampUtcMs: string;
          scope: string;
        }[]) {
          entry.document = entry.reduce(
            entry.document as never,
            action as never,
          );
          delivered.push(
            operation({
              documentId: variables.id as string,
              documentType: entry.type,
              type: action.type,
              input: action.input,
              at: action.timestampUtcMs,
              signer: { address: ALICE, appKey: ALICE_KEY },
              state: entry.document.state.global,
              scopes: auth(entry.policy as never),
            }),
          );
        }
        return Promise.resolve({});
      },
    } as unknown as SeedContext;
    await seedBurnupFixtures(ctx);
    await index.onOperations(delivered);

    const cycleId = (
      live.get("p1")!.document.state.global.cycles as { id: string }[]
    )[0].id;
    const scope = await reads.scopeOf(store, "w1", ALICE, () =>
      Promise.resolve({ kind: "all" as const }),
    );
    const result = await widgets.burnup(
      store,
      scope,
      {
        query: {
          workspaceId: "w1",
          projectId: "p1",
          filters: null,
          today: fixture.today,
          timeZone: "UTC",
        },
        source: { kind: "CYCLE", cycleId },
        measure: "COUNT",
        days: 90,
        forecastWeeks: fixture.weeks,
      },
      fixture.today,
    );
    expect(
      (result.days as { date: string; scope: number; completed: number }[]).map(
        (day) => [day.date, day.scope, day.completed],
      ),
    ).toEqual(fixture.days.map((day) => [day.day, day.scope, day.completed]));
    const projection = result.forecast!;
    expect(projection.projected).toBe(fixture.expected.projected);
    expect(projection.optimistic).toBe(fixture.expected.optimistic);
    expect(projection.pessimistic).toBe(fixture.expected.pessimistic);
    expect(projection.velocity).toBeCloseTo(fixture.expected.velocity, 9);
    expect(projection.growth).toBeCloseTo(fixture.expected.growth, 9);
  });
});
