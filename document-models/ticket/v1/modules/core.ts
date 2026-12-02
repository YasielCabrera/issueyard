import { ph } from "document-model";
import {
  ActorInput,
  AssigneeInput,
  AutomationReason,
  Priority,
  RelationKind,
  TicketSource,
  at,
  calendarDate,
  notImplemented,
} from "../../../shared/types.js";
import { ticketModel } from "../definition.js";

const SortKeyInvalid = { code: "SORT_KEY_INVALID" };
const AssigneeInvalid = { code: "ASSIGNEE_INVALID" };
const AssigneeLimit = { code: "ASSIGNEE_LIMIT" };
const LabelLimit = { code: "LABEL_LIMIT" };

const assigneeFields = () => ({
  address: ph.EthereumAddress(),
  githubLogin: ph.String(),
  at: at(),
});

export const ticketCore = ticketModel.module("core", {
  operations: ({ global }) => ({
    initTicket: global({
      input: ph.input({
        fields: {
          projectId: ph.PHID({ required: true }),
          title: ph.String({ required: true }),
          description: ph.String({ required: true }),
          revisionId: ph.OID({ required: true }),
          statusId: ph.OID({ required: true }),
          sortKey: ph.String({ required: true }),
          priority: ph.ref(Priority, { required: true }),
          source: ph.ref(TicketSource, { required: true }),
          assignees: ph.list(ph.ref(AssigneeInput, { required: true })),
          labelIds: ph.list(ph.OID({ required: true })),
          estimate: ph.Float(),
          startDate: calendarDate(),
          dueDate: calendarDate(),
          cycleId: ph.OID(),
          initiativeId: ph.PHID(),
          parentId: ph.PHID(),
          actorLabel: ph.String(),
          createdAt: ph.DateTime({
            description: "Bot-only override for imports; defaults to at.",
          }),
          createdBy: ph.ref(ActorInput, {
            description:
              "Bot-only override for imports; defaults to the signer.",
          }),
          at: at(),
        },
      }),
      errors: {
        AlreadyInitialized: { code: "ALREADY_INITIALIZED" },
        TitleInvalid: { code: "TITLE_INVALID" },
        DescriptionTooLong: { code: "DESCRIPTION_TOO_LONG" },
        SortKeyInvalid,
        AssigneeInvalid,
        AssigneeLimit,
        LabelLimit,
        EstimateInvalid: { code: "ESTIMATE_INVALID" },
        DatesOutOfOrder: { code: "DATES_OUT_OF_ORDER" },
        InvalidInput: { code: "INVALID_INPUT" },
      },
      reduce: notImplemented,
    }),

    setTitle: global({
      input: ph.input({
        fields: { title: ph.String({ required: true }), at: at() },
      }),
      errors: { TitleInvalid: { code: "TITLE_INVALID" } },
      reduce: notImplemented,
    }),

    setDescription: global({
      input: ph.input({
        fields: {
          description: ph.String({ required: true }),
          expectedRevisionId: ph.OID({ required: true }),
          revisionId: ph.OID({ required: true }),
          at: at(),
        },
      }),
      errors: {
        DescriptionTooLong: { code: "DESCRIPTION_TOO_LONG" },
        StaleRevision: { code: "STALE_REVISION" },
      },
      reduce: notImplemented,
    }),

    setStatus: global({
      input: ph.input({
        fields: {
          statusId: ph.OID({ required: true }),
          sortKey: ph.String({ required: true }),
          reason: ph.ref(AutomationReason, {
            description: "Bot-only: the rule that made the move.",
          }),
          at: at(),
        },
      }),
      errors: { SortKeyInvalid },
      reduce: notImplemented,
    }),

    setSortKey: global({
      input: ph.input({
        fields: { sortKey: ph.String({ required: true }), at: at() },
      }),
      errors: { SortKeyInvalid },
      reduce: notImplemented,
    }),

    setPriority: global({
      input: ph.input({
        fields: { priority: ph.ref(Priority, { required: true }), at: at() },
      }),
      reduce: notImplemented,
    }),

    addAssignee: global({
      input: ph.input({ fields: assigneeFields() }),
      errors: { AssigneeInvalid, AssigneeLimit },
      reduce: notImplemented,
    }),

    removeAssignee: global({
      input: ph.input({ fields: assigneeFields() }),
      errors: { AssigneeInvalid },
      reduce: notImplemented,
    }),

    setAgent: global({
      input: ph.input({
        fields: {
          agentId: ph.OID({ required: true }),
          note: ph.String(),
          at: at(),
        },
      }),
      reduce: notImplemented,
    }),

    clearAgent: global({
      input: ph.input({ fields: { at: at() } }),
      reduce: notImplemented,
    }),

    addLabel: global({
      input: ph.input({
        fields: { labelId: ph.OID({ required: true }), at: at() },
      }),
      errors: { LabelLimit },
      reduce: notImplemented,
    }),

    removeLabel: global({
      input: ph.input({
        fields: { labelId: ph.OID({ required: true }), at: at() },
      }),
      reduce: notImplemented,
    }),

    setEstimate: global({
      input: ph.input({ fields: { estimate: ph.Float(), at: at() } }),
      errors: { EstimateInvalid: { code: "ESTIMATE_INVALID" } },
      reduce: notImplemented,
    }),

    setDates: global({
      input: ph.input({
        fields: {
          startDate: calendarDate(),
          dueDate: calendarDate(),
          at: at(),
        },
      }),
      errors: { DatesOutOfOrder: { code: "DATES_OUT_OF_ORDER" } },
      reduce: notImplemented,
    }),

    setCycle: global({
      input: ph.input({ fields: { cycleId: ph.OID(), at: at() } }),
      reduce: notImplemented,
    }),

    setInitiative: global({
      input: ph.input({ fields: { initiativeId: ph.PHID(), at: at() } }),
      reduce: notImplemented,
    }),

    setParent: global({
      input: ph.input({
        fields: {
          parentId: ph.PHID(),
          reason: ph.ref(AutomationReason, {
            description: "Bot-only: LOOP, DEPTH or PARENT_DELETED.",
          }),
          at: at(),
        },
      }),
      reduce: notImplemented,
    }),

    addRelation: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          kind: ph.ref(RelationKind, { required: true }),
          targetTicketId: ph.PHID({ required: true }),
          at: at(),
        },
      }),
      reduce: notImplemented,
    }),

    removeRelation: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      reduce: notImplemented,
    }),

    archive: global({
      input: ph.input({
        fields: {
          reason: ph.ref(AutomationReason, {
            description: "Bot-only: AUTO_ARCHIVE.",
          }),
          at: at(),
        },
      }),
      errors: { AlreadyArchived: { code: "ALREADY_ARCHIVED" } },
      reduce: notImplemented,
    }),

    restore: global({
      input: ph.input({ fields: { at: at() } }),
      errors: { NotArchived: { code: "NOT_ARCHIVED" } },
      reduce: notImplemented,
    }),

    moveToProject: global({
      input: ph.input({
        fields: {
          projectId: ph.PHID({ required: true }),
          statusId: ph.OID({ required: true }),
          labelIds: ph.list(ph.OID({ required: true }), { required: true }),
          parentId: ph.PHID(),
          at: at(),
        },
      }),
      errors: { InvalidInput: { code: "INVALID_INPUT" }, LabelLimit },
      reduce: notImplemented,
    }),
  }),
});
