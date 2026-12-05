/**
 * Burn-up fixtures (11 "Widget catalog", burnup; 16 "Shared harnesses"): named
 * per-day series with hand-computed expected dates, and a seed step that
 * materializes one of them as tickets with pinned action timestamps.
 */
import type { BurnupDayInput } from "../../packages/planning/src/forecast.js";
import { generateId } from "document-model/core";
import { Project } from "../../document-models/project/index.js";
import { Ticket } from "../../document-models/ticket/index.js";
import type { SeedContext } from "./context.js";

export type BurnupFixture = {
  name: string;
  start: string;
  end: string;
  today: string;
  weeks: number;
  days: BurnupDayInput[];
  expected: {
    velocity: number;
    growth: number;
    projected: string | null;
    optimistic: string | null;
    pessimistic: string | null;
    none: "NO_COMPLETIONS" | "NOTHING_LEFT" | null;
  };
};

const DAY_MS = 86_400_000;
const addDays = (day: string, count: number) =>
  new Date(Date.parse(day) + count * DAY_MS).toISOString().slice(0, 10);

/** One row per day from `start`; `started` stays 0 where a series does not use it. */
function series(
  start: string,
  scope: number[],
  completed: number[],
): BurnupDayInput[] {
  return scope.map((value, index) => ({
    day: addDays(start, index),
    scope: value,
    started: Math.min(value, completed[index] + 1),
    completed: completed[index],
  }));
}

export const BURNUP_FIXTURES: BurnupFixture[] = [
  {
    // Cycle on its third day: one window clipped to 3 days, weight 1.
    // Before the first day: scope 10 (the opening scope is not growth), completed 0.
    // velocity = 3 / 3 = 1; growth = (12 - 10) / 3 = 2/3
    // remaining = 12 - 3 = 9; extra = 2/3 * 9 / 1 = 6; daysToGo = (9 + 6) / 1 = 15
    // projected = Mar 4 + 15 = Mar 19; optimistic = ceil(15 * 0.6 = 9) = Mar 13;
    // pessimistic = ceil(15 * 1.4 = 21) = Mar 25
    name: "cycle on its third day",
    start: "2026-03-02",
    end: "2026-03-15",
    today: "2026-03-04",
    weeks: 4,
    days: series("2026-03-02", [10, 10, 12], [0, 1, 3]),
    expected: {
      velocity: 1,
      growth: 2 / 3,
      projected: "2026-03-19",
      optimistic: "2026-03-13",
      pessimistic: "2026-03-25",
      none: null,
    },
  },
  {
    // Two full windows, w1 (Feb 23 to Mar 1, weight 2) and w2 (Feb 16 to Feb 22, weight 1).
    // w1: completed 3 -> 10 = 7 in 7 days = 1; scope 20 -> 22 = 2/7
    // w2: completed 0 -> 3 = 3/7; scope 0 change (opening scope 20)
    // velocity = (2 * 1 + 1 * 3/7) / 3 = 17/21; growth = (2 * 2/7) / 3 = 4/21
    // remaining = 22 - 10 = 12; extra = (4/21 * 12) / (17/21) = 48/17
    // daysToGo = (12 + 48/17) / (17/21) = 18.31; projected = Mar 1 + ceil(18.31 = 19) = Mar 20
    // optimistic = ceil(18.31 * 0.6 = 10.99) = 11 -> Mar 12
    // pessimistic = ceil(18.31 * 1.4 = 25.64) = 26 -> Mar 27
    name: "two weighted windows",
    start: "2026-02-16",
    end: "2026-03-15",
    today: "2026-03-01",
    weeks: 4,
    days: series(
      "2026-02-16",
      [20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 22],
      [0, 0, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    ),
    expected: {
      velocity: 17 / 21,
      growth: 4 / 21,
      projected: "2026-03-20",
      optimistic: "2026-03-12",
      pessimistic: "2026-03-27",
      none: null,
    },
  },
  {
    // The same series with forecastWeeks 1: only w1 counts.
    // velocity = 1; growth = 2/7; remaining = 12; extra = 2/7 * 12 = 24/7
    // daysToGo = 12 + 24/7 = 15.43; projected = Mar 1 + 16 = Mar 17
    // optimistic = ceil(9.26) = 10 -> Mar 11; pessimistic = ceil(21.6) = 22 -> Mar 23
    name: "one forecast week",
    start: "2026-02-16",
    end: "2026-03-15",
    today: "2026-03-01",
    weeks: 1,
    days: series(
      "2026-02-16",
      [20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 22],
      [0, 0, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    ),
    expected: {
      velocity: 1,
      growth: 2 / 7,
      projected: "2026-03-17",
      optimistic: "2026-03-11",
      pessimistic: "2026-03-23",
      none: null,
    },
  },
  {
    // Scope shrinks: growth = max(0, (6 - 8) / 3) = 0
    // velocity = 2 / 3; remaining = 6 - 2 = 4; daysToGo = 4 / (2/3) = 6
    // projected = Mar 4 + 6 = Mar 10; optimistic = ceil(3.6) = 4 -> Mar 8;
    // pessimistic = ceil(8.4) = 9 -> Mar 13
    name: "shrinking scope",
    start: "2026-03-02",
    end: "2026-03-15",
    today: "2026-03-04",
    weeks: 4,
    days: series("2026-03-02", [8, 7, 6], [0, 1, 2]),
    expected: {
      velocity: 2 / 3,
      growth: 0,
      projected: "2026-03-10",
      optimistic: "2026-03-08",
      pessimistic: "2026-03-13",
      none: null,
    },
  },
  {
    name: "no completions",
    start: "2026-03-02",
    end: "2026-03-15",
    today: "2026-03-03",
    weeks: 4,
    days: series("2026-03-02", [5, 5], [0, 0]),
    expected: {
      velocity: 0,
      growth: 0,
      projected: null,
      optimistic: null,
      pessimistic: null,
      none: "NO_COMPLETIONS",
    },
  },
  {
    name: "nothing left",
    start: "2026-03-02",
    end: "2026-03-15",
    today: "2026-03-03",
    weeks: 4,
    days: series("2026-03-02", [4, 4], [2, 4]),
    expected: {
      velocity: 2,
      growth: 0,
      projected: null,
      optimistic: null,
      pessimistic: null,
      none: "NOTHING_LEFT",
    },
  },
];

const ACTIVE_FIXTURE = "cycle on its third day";

/**
 * Materializes the "cycle on its third day" series in the first project: a
 * cycle running from the fixture's start, and one ticket per unit of the
 * largest scope, each carrying the timestamps of the day it joined the
 * cycle and the day it was completed. The index stamps a stretch with the
 * operation's `timestampUtcMs`, so each action carries its fixture day there.
 * The tickets must already exist before the fixture's start, as an in-process
 * seed's do. Needs a project with cycles on.
 */
export async function seedBurnupFixtures(ctx: SeedContext): Promise<void> {
  const fixture = BURNUP_FIXTURES.find((row) => row.name === ACTIVE_FIXTURE)!;
  const projectId = ctx.projects[0];
  if (projectId === undefined) return;
  const project = await ctx.read<{
    statuses: { id: string; category: string }[];
  }>(projectId);
  const completedStatus = project.statuses.find(
    (status) => status.category === "COMPLETED",
  )!;
  const stamp = (day: string, hour: number) =>
    `${day}T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const execute = (id: string, actions: ReturnType<typeof action>[]) =>
    ctx.reactor(
      `mutation ($id: String!, $actions: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $actions) { id } }`,
      { id, actions },
    );
  const action = (
    value: { type: string; input: unknown; scope: string },
    at: string,
  ) => ({
    id: ctx.timeline?.id() ?? generateId(),
    type: value.type,
    timestampUtcMs: at,
    input: value.input,
    scope: value.scope,
  });

  const cycleId = ctx.timeline?.id() ?? generateId();
  await execute(projectId, [
    action(
      Project.actions.addCycle({
        id: cycleId,
        name: fixture.name,
        startDate: fixture.start,
        endDate: fixture.end,
        at: stamp(fixture.start, 0),
      }),
      stamp(fixture.start, 0),
    ),
  ]);

  const joined: string[] = [];
  const done: string[] = [];
  for (const row of fixture.days) {
    while (joined.length < row.scope) joined.push(row.day);
    while (done.length < row.completed) done.push(row.day);
  }
  const owners = ctx.ticketIds.filter(
    (ticket) => ticket.projectId === projectId,
  );
  for (const [index, day] of joined.entries()) {
    const ticket = owners[index];
    if (ticket === undefined) break;
    const actions = [
      action(
        Ticket.actions.setCycle({ cycleId, at: stamp(day, 1) }),
        stamp(day, 1),
      ),
    ];
    const completedOn = done[index];
    if (completedOn !== undefined)
      actions.push(
        action(
          Ticket.actions.setStatus({
            statusId: completedStatus.id,
            sortKey: `z${index.toString(36).padStart(4, "0")}`,
            at: stamp(completedOn, 2),
          }),
          stamp(completedOn, 2),
        ),
      );
    await execute(ticket.id, actions);
  }
}
