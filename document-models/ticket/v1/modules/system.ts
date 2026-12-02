import { ph } from "document-model";
import { at, notImplemented } from "../../../shared/types.js";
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
      reduce: notImplemented,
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
      reduce: notImplemented,
    }),

    registerPlan: global({
      input: planInput(),
      errors: { DuplicatePlanNumber: { code: "DUPLICATE_PLAN_NUMBER" } },
      reduce: notImplemented,
    }),

    unregisterPlan: global({
      input: planInput(),
      errors: { PlanNotFound: { code: "PLAN_NOT_FOUND" } },
      reduce: notImplemented,
    }),
  }),
});
