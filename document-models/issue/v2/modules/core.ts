import { ph } from "document-model";
import {
  ActorInput,
  AssigneeInput,
  AutomationReason,
  Priority,
  RelationKind,
  IssueSource,
  at,
  calendarDate,
} from "../../../shared/types.js";
import { ACTOR_LABEL_MAX, actorOf } from "../../../shared/rules.js";
import { applySetAgent } from "../../../../packages/agent-sessions/src/index.js";
import { AgentSessionState, issueModel } from "../definition.js";
import {
  ASSIGNEE_MAX,
  agentSessionTooLong,
  DESCRIPTION_MAX,
  LABEL_MAX,
  assigneeOf,
  datesInOrder,
  isEstimate,
  isInitialized,
  isSortKey,
  sameAssignee,
  titleOf,
  unique,
} from "../rules.js";

const SortKeyInvalid = { code: "SORT_KEY_INVALID" };
const AssigneeInvalid = { code: "ASSIGNEE_INVALID" };
const AssigneeLimit = { code: "ASSIGNEE_LIMIT" };
const LabelLimit = { code: "LABEL_LIMIT" };

const assigneeFields = () => ({
  address: ph.EthereumAddress(),
  githubLogin: ph.String(),
  at: at(),
});

export const issueCore = issueModel.module("core", {
  operations: ({ global }) => ({
    initIssue: global({
      input: ph.input({
        fields: {
          projectId: ph.PHID({ required: true }),
          title: ph.String({ required: true }),
          description: ph.String({ required: true }),
          revisionId: ph.OID({ required: true }),
          statusId: ph.OID({ required: true }),
          sortKey: ph.String({ required: true }),
          priority: ph.ref(Priority, { required: true }),
          source: ph.ref(IssueSource, { required: true }),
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
      reduce(state, input, { errors, action }) {
        if (isInitialized(state)) throw new errors.AlreadyInitialized();
        const title = titleOf(input.title);
        if (title === null) throw new errors.TitleInvalid();
        if (input.description.length > DESCRIPTION_MAX) {
          throw new errors.DescriptionTooLong();
        }
        if (!isSortKey(input.sortKey)) throw new errors.SortKeyInvalid();
        const assignees: NonNullable<ReturnType<typeof assigneeOf>>[] = [];
        for (const value of input.assignees ?? []) {
          const assignee = assigneeOf(value);
          if (assignee === null) throw new errors.AssigneeInvalid();
          if (!assignees.some((a) => sameAssignee(a, assignee))) {
            assignees.push(assignee);
          }
        }
        if (assignees.length > ASSIGNEE_MAX) throw new errors.AssigneeLimit();
        const labelIds = unique(input.labelIds ?? []);
        if (labelIds.length > LABEL_MAX) throw new errors.LabelLimit();
        if (!isEstimate(input.estimate)) throw new errors.EstimateInvalid();
        if (!datesInOrder(input.startDate, input.dueDate)) {
          throw new errors.DatesOutOfOrder();
        }
        if ((input.actorLabel?.length ?? 0) > ACTOR_LABEL_MAX) {
          throw new errors.InvalidInput();
        }
        state.projectId = input.projectId;
        state.source = input.source;
        state.title = title;
        state.description = input.description;
        state.descriptionRevision = 1;
        state.descriptionRevisionId = input.revisionId;
        state.statusId = input.statusId;
        state.sortKey = input.sortKey;
        state.priority = input.priority;
        state.assignees = assignees;
        state.labelIds = labelIds;
        state.estimate = input.estimate ?? null;
        state.startDate = input.startDate ?? null;
        state.dueDate = input.dueDate ?? null;
        state.cycleId = input.cycleId ?? null;
        state.initiativeId = input.initiativeId ?? null;
        state.parentId = input.parentId ?? null;
        state.createdAt = input.createdAt ?? input.at;
        state.createdBy = input.createdBy
          ? {
              address: input.createdBy.address ?? null,
              appKey: input.createdBy.appKey ?? null,
              label: input.createdBy.label ?? null,
              githubLogin: input.createdBy.githubLogin ?? null,
            }
          : actorOf(action, input.actorLabel);
      },
    }),

    setTitle: global({
      input: ph.input({
        fields: { title: ph.String({ required: true }), at: at() },
      }),
      errors: { TitleInvalid: { code: "TITLE_INVALID" } },
      reduce(state, input, { errors }) {
        const title = titleOf(input.title);
        if (title === null) throw new errors.TitleInvalid();
        state.title = title;
      },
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
      reduce(state, input, { errors }) {
        if (!isSortKey(input.sortKey)) throw new errors.SortKeyInvalid();
        state.statusId = input.statusId;
        state.sortKey = input.sortKey;
      },
    }),

    setSortKey: global({
      input: ph.input({
        fields: { sortKey: ph.String({ required: true }), at: at() },
      }),
      errors: { SortKeyInvalid },
      reduce(state, input, { errors }) {
        if (!isSortKey(input.sortKey)) throw new errors.SortKeyInvalid();
        state.sortKey = input.sortKey;
      },
    }),

    setPriority: global({
      input: ph.input({
        fields: { priority: ph.ref(Priority, { required: true }), at: at() },
      }),
      reduce(state, input) {
        state.priority = input.priority;
      },
    }),

    addAssignee: global({
      input: ph.input({ fields: assigneeFields() }),
      errors: { AssigneeInvalid, AssigneeLimit },
      reduce(state, input, { errors }) {
        const assignee = assigneeOf(input);
        if (assignee === null) throw new errors.AssigneeInvalid();
        if (state.assignees.some((a) => sameAssignee(a, assignee))) return;
        if (state.assignees.length >= ASSIGNEE_MAX) {
          throw new errors.AssigneeLimit();
        }
        state.assignees.push(assignee);
      },
    }),

    removeAssignee: global({
      input: ph.input({ fields: assigneeFields() }),
      errors: { AssigneeInvalid },
      reduce(state, input, { errors }) {
        const assignee = assigneeOf(input);
        if (assignee === null) throw new errors.AssigneeInvalid();
        state.assignees = state.assignees.filter(
          (a) => !sameAssignee(a, assignee),
        );
      },
    }),

    setAgent: global({
      input: ph.input({
        fields: {
          id: ph.OID({
            required: true,
            description: "The row's id when the call adds a session.",
          }),
          agentId: ph.OID({ required: true }),
          sessionId: ph.String(),
          state: ph.ref(AgentSessionState, {
            description: "WORKING when absent. FINISHED ends a session.",
          }),
          note: ph.String(),
          tool: ph.String(),
          host: ph.String(),
          cwd: ph.String(),
          url: ph.URL(),
          at: at(),
        },
      }),
      errors: {
        InvalidInput: { code: "INVALID_INPUT" },
        DuplicateId: { code: "DUPLICATE_ID" },
      },
      reduce(state, input, { errors }) {
        const tooLong = agentSessionTooLong(input);
        if (tooLong) throw new errors.InvalidInput(`${tooLong} is too long.`);
        const result = applySetAgent(state.agents, input);
        if ("duplicateId" in result)
          throw new errors.DuplicateId(`Agent session ${input.id} exists.`);
        if (result.agents !== state.agents) state.agents = result.agents;
      },
    }),

    clearAgent: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      reduce(state, input) {
        state.agents = state.agents.filter((entry) => entry.id !== input.id);
      },
    }),

    addLabel: global({
      input: ph.input({
        fields: { labelId: ph.OID({ required: true }), at: at() },
      }),
      errors: { LabelLimit },
      reduce(state, input, { errors }) {
        if (state.labelIds.includes(input.labelId)) return;
        if (state.labelIds.length >= LABEL_MAX) throw new errors.LabelLimit();
        state.labelIds.push(input.labelId);
      },
    }),

    removeLabel: global({
      input: ph.input({
        fields: { labelId: ph.OID({ required: true }), at: at() },
      }),
      reduce(state, input) {
        state.labelIds = state.labelIds.filter((id) => id !== input.labelId);
      },
    }),

    setEstimate: global({
      input: ph.input({ fields: { estimate: ph.Float(), at: at() } }),
      errors: { EstimateInvalid: { code: "ESTIMATE_INVALID" } },
      reduce(state, input, { errors }) {
        if (!isEstimate(input.estimate)) throw new errors.EstimateInvalid();
        state.estimate = input.estimate ?? null;
      },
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
      reduce(state, input, { errors }) {
        if (!datesInOrder(input.startDate, input.dueDate)) {
          throw new errors.DatesOutOfOrder();
        }
        state.startDate = input.startDate ?? null;
        state.dueDate = input.dueDate ?? null;
      },
    }),

    setCycle: global({
      input: ph.input({ fields: { cycleId: ph.OID(), at: at() } }),
      reduce(state, input) {
        state.cycleId = input.cycleId ?? null;
      },
    }),

    setInitiative: global({
      input: ph.input({ fields: { initiativeId: ph.PHID(), at: at() } }),
      reduce(state, input) {
        state.initiativeId = input.initiativeId ?? null;
      },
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
      reduce(state, input) {
        state.parentId = input.parentId ?? null;
      },
    }),

    addRelation: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          kind: ph.ref(RelationKind, { required: true }),
          targetIssueId: ph.PHID({ required: true }),
          at: at(),
        },
      }),
      reduce(state, input) {
        const exists = state.relations.some(
          (r) =>
            r.id === input.id ||
            (r.kind === input.kind && r.targetIssueId === input.targetIssueId),
        );
        if (exists) return;
        state.relations.push({
          id: input.id,
          kind: input.kind,
          targetIssueId: input.targetIssueId,
          createdAt: input.at,
        });
      },
    }),

    removeRelation: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      reduce(state, input) {
        state.relations = state.relations.filter((r) => r.id !== input.id);
      },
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
      reduce(state, input, { errors }) {
        if (state.archivedAt != null) throw new errors.AlreadyArchived();
        state.archivedAt = input.at;
      },
    }),

    restore: global({
      input: ph.input({ fields: { at: at() } }),
      errors: { NotArchived: { code: "NOT_ARCHIVED" } },
      reduce(state, _input, { errors }) {
        if (state.archivedAt == null) throw new errors.NotArchived();
        state.archivedAt = null;
      },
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
      reduce(state, input, { errors }) {
        if (input.projectId === state.projectId) {
          throw new errors.InvalidInput();
        }
        const labelIds = unique(input.labelIds);
        if (labelIds.length > LABEL_MAX) throw new errors.LabelLimit();
        if (state.number != null) {
          state.formerNumbers.push({
            projectId: state.projectId,
            number: state.number,
            reason: "MOVED",
          });
        }
        state.number = null;
        state.cycleId = null;
        state.projectId = input.projectId;
        state.statusId = input.statusId;
        state.labelIds = labelIds;
        state.parentId = input.parentId ?? null;
      },
    }),
  }),
});
