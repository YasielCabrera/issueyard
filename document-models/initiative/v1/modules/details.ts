import { ph } from "document-model";
import {
  InitiativeStatus,
  Priority,
  at,
  calendarDate,
} from "../../../shared/types.js";
import { actorOf } from "../../../shared/rules.js";
import { initiativeModel } from "../definition.js";

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 100_000;

const TitleInvalid = { code: "TITLE_INVALID" };
const DescriptionTooLong = { code: "DESCRIPTION_TOO_LONG" };
const InvalidDateRange = { code: "INVALID_DATE_RANGE" };

const cleanTitle = (title: string) => {
  const trimmed = title.trim();
  const valid =
    trimmed.length >= 1 &&
    trimmed.length <= TITLE_MAX &&
    !/[\r\n]/.test(trimmed);
  return valid ? trimmed : null;
};

const rangeInvalid = (
  start: string | null | undefined,
  target: string | null | undefined,
) => start != null && target != null && target < start;

export const initiativeDetails = initiativeModel.module("details", {
  operations: ({ global }) => ({
    initInitiative: global({
      input: ph.input({
        fields: {
          title: ph.String({ required: true }),
          description: ph.String(),
          revisionId: ph.OID({ required: true }),
          status: ph.ref(InitiativeStatus),
          ownerAddress: ph.EthereumAddress(),
          priority: ph.ref(Priority),
          startDate: calendarDate(),
          targetDate: calendarDate(),
          projectIds: ph.list(ph.PHID({ required: true })),
          at: at(),
        },
      }),
      errors: {
        AlreadyInitialized: { code: "ALREADY_INITIALIZED" },
        TitleInvalid,
        DescriptionTooLong,
        InvalidDateRange,
      },
      reduce(state, input, { errors, action }) {
        if (state.descriptionRevisionId !== "") {
          throw new errors.AlreadyInitialized();
        }
        const title = cleanTitle(input.title);
        if (title === null) throw new errors.TitleInvalid();
        const description = input.description ?? "";
        if (description.length > DESCRIPTION_MAX) {
          throw new errors.DescriptionTooLong();
        }
        const startDate = input.startDate ?? null;
        const targetDate = input.targetDate ?? null;
        if (rangeInvalid(startDate, targetDate)) {
          throw new errors.InvalidDateRange();
        }
        state.title = title;
        state.description = description;
        state.descriptionRevision = 1;
        state.descriptionRevisionId = input.revisionId;
        state.status = input.status ?? "PLANNED";
        state.ownerAddress = input.ownerAddress?.toLowerCase() ?? null;
        state.priority = input.priority ?? "NONE";
        state.startDate = startDate;
        state.targetDate = targetDate;
        state.projectIds = [...new Set(input.projectIds ?? [])];
        state.createdAt = input.at;
        state.createdBy = actorOf(action);
      },
    }),

    setInitiativeTitle: global({
      input: ph.input({
        fields: { title: ph.String({ required: true }), at: at() },
      }),
      errors: { TitleInvalid },
      reduce(state, input, { errors }) {
        const title = cleanTitle(input.title);
        if (title === null) throw new errors.TitleInvalid();
        state.title = title;
      },
    }),

    setInitiativeDescription: global({
      input: ph.input({
        fields: {
          description: ph.String({ required: true }),
          expectedRevisionId: ph.OID({ required: true }),
          revisionId: ph.OID({ required: true }),
          at: at(),
        },
      }),
      errors: {
        DescriptionTooLong,
        StaleRevision: { code: "STALE_REVISION" },
      },
      reduce(state, input, { errors }) {
        if (input.description.length > DESCRIPTION_MAX) {
          throw new errors.DescriptionTooLong();
        }
        if (input.expectedRevisionId !== state.descriptionRevisionId) {
          throw new errors.StaleRevision();
        }
        state.description = input.description;
        state.descriptionRevision += 1;
        state.descriptionRevisionId = input.revisionId;
      },
    }),

    setInitiativeStatus: global({
      input: ph.input({
        fields: {
          status: ph.ref(InitiativeStatus, { required: true }),
          at: at(),
        },
      }),
      reduce(state, input) {
        state.status = input.status;
      },
    }),

    setInitiativeOwner: global({
      input: ph.input({
        fields: { ownerAddress: ph.EthereumAddress(), at: at() },
      }),
      reduce(state, input) {
        state.ownerAddress = input.ownerAddress?.toLowerCase() ?? null;
      },
    }),

    setInitiativePriority: global({
      input: ph.input({
        fields: { priority: ph.ref(Priority, { required: true }), at: at() },
      }),
      reduce(state, input) {
        state.priority = input.priority;
      },
    }),

    setInitiativeDates: global({
      input: ph.input({
        fields: {
          startDate: calendarDate(),
          targetDate: calendarDate(),
          at: at(),
        },
      }),
      errors: { InvalidDateRange },
      reduce(state, input, { errors }) {
        const startDate =
          input.startDate === undefined ? state.startDate : input.startDate;
        const targetDate =
          input.targetDate === undefined ? state.targetDate : input.targetDate;
        if (rangeInvalid(startDate, targetDate)) {
          throw new errors.InvalidDateRange();
        }
        state.startDate = startDate;
        state.targetDate = targetDate;
      },
    }),

    addInitiativeProject: global({
      input: ph.input({
        fields: { projectId: ph.PHID({ required: true }), at: at() },
      }),
      reduce(state, input) {
        if (!state.projectIds.includes(input.projectId)) {
          state.projectIds.push(input.projectId);
        }
      },
    }),

    removeInitiativeProject: global({
      input: ph.input({
        fields: { projectId: ph.PHID({ required: true }), at: at() },
      }),
      reduce(state, input) {
        state.projectIds = state.projectIds.filter(
          (id) => id !== input.projectId,
        );
      },
    }),
  }),
});
