import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { issueModel } from "../definition.js";
import {
  NumberAlreadyAssigned,
  ProjectMismatch,
  NumberMismatch,
  DuplicatePlanNumber,
  PlanNotFound,
} from "../errors.js";

const planInput = () =>
  ph.input({
    fields: {
      planId: ph.PHID({ required: true }),
      number: ph.Int({ required: true }),
      at: at(),
    },
  });

export const issueSystem = issueModel.module("system", {
  operations: ({ global }) => ({
    assignNumber: global({
      input: ph.input({
        fields: {
          number: ph.Int({ required: true }),
          projectId: ph.PHID({ required: true }),
          at: at(),
        },
      }),
      errors: [NumberAlreadyAssigned, ProjectMismatch],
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
      errors: [NumberMismatch, ProjectMismatch],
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
      errors: [DuplicatePlanNumber],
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
      errors: [PlanNotFound],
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
