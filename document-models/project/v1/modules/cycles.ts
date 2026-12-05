import { ph } from "document-model";
import { at, calendarDate } from "../../../shared/types.js";
import {
  cycleState,
  overlaps,
  utcDay,
  type CycleDates,
} from "../../../../packages/planning/src/index.js";
import { trimmedLengthWithin } from "../../../shared/rules.js";
import { projectModel } from "../definition.js";

const CYCLE_NAME_MAX = 80;
const CYCLE_GOAL_MAX = 500;

const goalOf = (goal: string | null | undefined) =>
  goal == null || goal === "" ? null : goal;

type Dated = {
  startDate?: string | null;
  endDate?: string | null;
  completedAt?: string | null;
};

/** The scalar fields are typed nullable even where the model requires them. */
const datesOf = (cycle: Dated): CycleDates => ({
  startDate: cycle.startDate ?? "",
  endDate: cycle.endDate ?? "",
  completedAt: cycle.completedAt ?? null,
});

const collides = (
  cycles: readonly (Dated & { id: string })[],
  candidate: Dated,
  exceptId?: string,
) =>
  cycles.some(
    (c) => c.id !== exceptId && overlaps(datesOf(c), datesOf(candidate)),
  );

const cycleError = (name: string) => ({ code: name });
const NameInvalid = cycleError("NAME_INVALID");
const GoalTooLong = cycleError("GOAL_TOO_LONG");
const InvalidCycleRange = cycleError("INVALID_CYCLE_RANGE");
const CycleOverlap = cycleError("CYCLE_OVERLAP");
const CycleNotFound = cycleError("CYCLE_NOT_FOUND");
const CycleNotActive = cycleError("CYCLE_NOT_ACTIVE");

export const projectCycles = projectModel.module("cycles", {
  operations: ({ global }) => ({
    addCycle: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String({ required: true }),
          goal: ph.String(),
          startDate: calendarDate({ required: true }),
          endDate: calendarDate({ required: true }),
          at: at(),
        },
      }),
      errors: { NameInvalid, GoalTooLong, InvalidCycleRange, CycleOverlap },
      reduce(state, input, { errors }) {
        if (state.cycles.some((c) => c.id === input.id)) return;
        if (!trimmedLengthWithin(input.name, 1, CYCLE_NAME_MAX)) {
          throw new errors.NameInvalid();
        }
        if ((input.goal?.length ?? 0) > CYCLE_GOAL_MAX) {
          throw new errors.GoalTooLong();
        }
        const { startDate, endDate } = datesOf(input);
        if (endDate < startDate) throw new errors.InvalidCycleRange();
        if (collides(state.cycles, input)) throw new errors.CycleOverlap();
        state.cycles.push({
          id: input.id,
          name: input.name.trim(),
          goal: goalOf(input.goal),
          startDate,
          endDate,
          completedAt: null,
        });
      },
    }),

    updateCycle: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String(),
          goal: ph.String(),
          startDate: calendarDate(),
          endDate: calendarDate(),
          at: at(),
        },
      }),
      errors: {
        CycleNotFound,
        NameInvalid,
        GoalTooLong,
        CycleDatesLocked: cycleError("CYCLE_DATES_LOCKED"),
        InvalidCycleRange,
        CycleOverlap,
      },
      reduce(state, input, { errors }) {
        const cycle = state.cycles.find((c) => c.id === input.id);
        if (!cycle) throw new errors.CycleNotFound();
        if (
          input.name != null &&
          !trimmedLengthWithin(input.name, 1, CYCLE_NAME_MAX)
        ) {
          throw new errors.NameInvalid();
        }
        if ((input.goal?.length ?? 0) > CYCLE_GOAL_MAX) {
          throw new errors.GoalTooLong();
        }
        const today = utcDay(input.at);
        const current = datesOf(cycle);
        const startDate = input.startDate ?? current.startDate;
        const endDate = input.endDate ?? current.endDate;
        const status = cycleState(current, today);
        const startMoves = startDate !== current.startDate;
        const endMoves = endDate !== current.endDate;
        if (
          (status === "COMPLETED" && (startMoves || endMoves)) ||
          (status === "ACTIVE" && (startMoves || (endMoves && endDate < today)))
        ) {
          throw new errors.CycleDatesLocked();
        }
        if (endDate < startDate) throw new errors.InvalidCycleRange();
        const next = { startDate, endDate, completedAt: current.completedAt };
        if (collides(state.cycles, next, cycle.id))
          throw new errors.CycleOverlap();
        if (input.name != null) cycle.name = input.name.trim();
        if (input.goal !== undefined) cycle.goal = goalOf(input.goal);
        cycle.startDate = startDate;
        cycle.endDate = endDate;
      },
    }),

    finishCycle: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { CycleNotFound, CycleNotActive },
      reduce(state, input, { errors }) {
        const cycle = state.cycles.find((c) => c.id === input.id);
        if (!cycle) throw new errors.CycleNotFound();
        if (cycleState(datesOf(cycle), utcDay(input.at)) !== "ACTIVE") {
          throw new errors.CycleNotActive();
        }
        cycle.completedAt = input.at;
      },
    }),

    startNextCycle: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          nextId: ph.OID({ required: true }),
          at: at(),
        },
      }),
      errors: {
        CycleNotFound,
        CycleNotActive,
        NotNextCycle: cycleError("NOT_NEXT_CYCLE"),
      },
      reduce(state, input, { errors }) {
        const cycle = state.cycles.find((c) => c.id === input.id);
        const next = state.cycles.find((c) => c.id === input.nextId);
        if (!cycle || !next) throw new errors.CycleNotFound();
        const today = utcDay(input.at);
        if (cycleState(datesOf(cycle), today) !== "ACTIVE") {
          throw new errors.CycleNotActive();
        }
        const earliest = state.cycles
          .filter((c) => cycleState(datesOf(c), today) === "UPCOMING")
          .sort((a, b) =>
            (a.startDate ?? "").localeCompare(b.startDate ?? ""),
          )[0];
        if (earliest?.id !== next.id) throw new errors.NotNextCycle();
        cycle.completedAt = input.at;
        next.startDate = today;
      },
    }),

    deleteCycle: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { CycleNotFound },
      reduce(state, input, { errors }) {
        if (!state.cycles.some((c) => c.id === input.id)) {
          throw new errors.CycleNotFound();
        }
        state.cycles = state.cycles.filter((c) => c.id !== input.id);
      },
    }),
  }),
});
