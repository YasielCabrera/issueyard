import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { ticketModel } from "../definition.js";

const ProjectMismatch = { code: "PROJECT_MISMATCH" };

const planInput = () =>
  ph.input({
    fields: {
      planId: ph.PHID({ required: true }),
      number: ph.Int({ required: true }),
      at: at(),
    },
  });

export const ticketSystem = ticketModel.module("system", {
  operations: ({ global }) => ({
    assignNumber: global({
      input: ph.input({
        fields: {
          number: ph.Int({ required: true }),
          projectId: ph.PHID({ required: true }),
          at: at(),
        },
      }),
      errors: {
        NumberAlreadyAssigned: { code: "NUMBER_ALREADY_ASSIGNED" },
        ProjectMismatch,
      },
      reduce(state, input, { errors }) {
        if (input.projectId !== state.projectId) {
          throw new errors.ProjectMismatch();
        }
        if (state.number != null) throw new errors.NumberAlreadyAssigned();
        state.number = input.number;
      },
    }),

    renumber: global({
      input: ph.input({
        fields: {
          number: ph.Int({ required: true }),
          projectId: ph.PHID({ required: true }),
          replaces: ph.Int({ required: true }),
          at: at(),
        },
      }),
      errors: { NumberMismatch: { code: "NUMBER_MISMATCH" }, ProjectMismatch },
      reduce(state, input, { errors }) {
        if (input.projectId !== state.projectId) {
          throw new errors.ProjectMismatch();
        }
        if (state.number !== input.replaces) throw new errors.NumberMismatch();
        state.formerNumbers.push({
          projectId: state.projectId,
          number: input.replaces,
          reason: "DUPLICATE",
        });
        state.number = input.number;
      },
    }),

    registerPlan: global({
      input: planInput(),
      errors: { DuplicatePlanNumber: { code: "DUPLICATE_PLAN_NUMBER" } },
      reduce(state, input, { errors }) {
        const registered = state.plans.find(
          (p) => p.planId === input.planId || p.number === input.number,
        );
        if (!registered) {
          state.plans.push({
            planId: input.planId,
            number: input.number,
            deletedAt: null,
          });
        } else if (
          registered.planId !== input.planId ||
          registered.number !== input.number
        ) {
          throw new errors.DuplicatePlanNumber();
        }
      },
    }),

    unregisterPlan: global({
      input: planInput(),
      errors: { PlanNotFound: { code: "PLAN_NOT_FOUND" } },
      reduce(state, input, { errors }) {
        const entry = state.plans.find(
          (p) => p.planId === input.planId && p.number === input.number,
        );
        if (!entry) throw new errors.PlanNotFound();
        entry.deletedAt ??= input.at;
      },
    }),
  }),
});
