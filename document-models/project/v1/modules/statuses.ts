import { ph } from "document-model";
import { CloseReason, StatusCategory, at } from "../../../shared/types.js";
import { isHexColor, trimmedLengthWithin } from "../../../shared/rules.js";
import { projectModel } from "../definition.js";
import { STATUS_NAME_MAX, sameName } from "../rules.js";

const isStatusName = (name: string) =>
  trimmedLengthWithin(name, 1, STATUS_NAME_MAX);

export const projectStatuses = projectModel.module("statuses", {
  operations: ({ global }) => ({
    addStatus: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String({ required: true }),
          category: ph.ref(StatusCategory, { required: true }),
          color: ph.String({ required: true }),
          at: at(),
        },
      }),
      errors: {
        StatusNameInvalid: { code: "STATUS_NAME_INVALID" },
        StatusNameTaken: { code: "STATUS_NAME_TAKEN" },
        ColorInvalid: { code: "COLOR_INVALID" },
      },
      reduce(state, input, { errors }) {
        if (!isStatusName(input.name)) throw new errors.StatusNameInvalid();
        if (state.statuses.some((s) => sameName(s.name, input.name))) {
          throw new errors.StatusNameTaken();
        }
        if (!isHexColor(input.color)) throw new errors.ColorInvalid();
        state.statuses.push({
          id: input.id,
          name: input.name.trim(),
          category: input.category,
          color: input.color,
          isDefault: false,
          closeReason: null,
          collapsedByDefault: false,
        });
      },
    }),

    updateStatus: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String(),
          color: ph.String(),
          category: ph.ref(StatusCategory),
          isDefault: ph.Boolean(),
          closeReason: ph.ref(CloseReason),
          collapsedByDefault: ph.Boolean(),
          at: at(),
        },
      }),
      errors: {
        StatusNotFound: { code: "STATUS_NOT_FOUND" },
        StatusNameInvalid: { code: "STATUS_NAME_INVALID" },
        StatusNameTaken: { code: "STATUS_NAME_TAKEN" },
        ColorInvalid: { code: "COLOR_INVALID" },
        CategoryChangeRefused: { code: "CATEGORY_CHANGE_REFUSED" },
        CloseReasonNotAllowed: { code: "CLOSE_REASON_NOT_ALLOWED" },
      },
      reduce(state, input, { errors }) {
        const status = state.statuses.find((s) => s.id === input.id);
        if (!status) throw new errors.StatusNotFound();
        if (input.name != null) {
          if (!isStatusName(input.name)) throw new errors.StatusNameInvalid();
          const taken = state.statuses.some(
            (s) => s.id !== status.id && sameName(s.name, input.name!),
          );
          if (taken) throw new errors.StatusNameTaken();
        }
        if (input.color != null && !isHexColor(input.color)) {
          throw new errors.ColorInvalid();
        }
        const category = input.category ?? status.category;
        if (category !== status.category) {
          const siblings = state.statuses.filter(
            (s) => s.category === status.category,
          );
          if (status.isDefault || siblings.length === 1) {
            throw new errors.CategoryChangeRefused();
          }
        }
        if (input.closeReason != null && category !== "CANCELED") {
          throw new errors.CloseReasonNotAllowed();
        }
        if (input.name != null) status.name = input.name.trim();
        if (input.color != null) status.color = input.color;
        status.category = category;
        if (category !== "CANCELED") status.closeReason = null;
        else if (input.closeReason !== undefined) {
          status.closeReason = input.closeReason;
        }
        if (input.collapsedByDefault != null) {
          status.collapsedByDefault = input.collapsedByDefault;
        }
        if (input.isDefault === true) {
          for (const s of state.statuses) {
            if (s.category === category) s.isDefault = s.id === status.id;
          }
        }
      },
    }),

    reorderStatuses: global({
      input: ph.input({
        fields: {
          category: ph.ref(StatusCategory, { required: true }),
          ids: ph.list(ph.OID({ required: true }), { required: true }),
          at: at(),
        },
      }),
      errors: {
        StatusNotFound: { code: "STATUS_NOT_FOUND" },
        ReorderIncomplete: { code: "REORDER_INCOMPLETE" },
      },
      reduce(state, input, { errors }) {
        const inCategory = state.statuses.filter(
          (s) => s.category === input.category,
        );
        const ordered = input.ids.map((id) =>
          inCategory.find((s) => s.id === id),
        );
        if (ordered.some((s) => s === undefined)) {
          throw new errors.StatusNotFound();
        }
        if (
          new Set(input.ids).size !== input.ids.length ||
          input.ids.length !== inCategory.length
        ) {
          throw new errors.ReorderIncomplete();
        }
        let next = 0;
        state.statuses = state.statuses.map((s) =>
          s.category === input.category ? ordered[next++]! : s,
        );
      },
    }),

    deleteStatus: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          reassignTo: ph.OID({ required: true }),
          at: at(),
        },
      }),
      errors: {
        StatusNotFound: { code: "STATUS_NOT_FOUND" },
        LastStatus: { code: "LAST_STATUS" },
        ReassignCategoryMismatch: { code: "REASSIGN_CATEGORY_MISMATCH" },
      },
      reduce(state, input, { errors }) {
        const status = state.statuses.find((s) => s.id === input.id);
        const target = state.statuses.find(
          (s) => s.id === input.reassignTo && s.id !== input.id,
        );
        if (!status || !target) throw new errors.StatusNotFound();
        const siblings = state.statuses.filter(
          (s) => s.category === status.category,
        );
        if (siblings.length === 1) throw new errors.LastStatus();
        if (target.category !== status.category) {
          throw new errors.ReassignCategoryMismatch();
        }
        if (status.isDefault) target.isDefault = true;
        state.statuses = state.statuses.filter((s) => s.id !== status.id);
        const repoint = (id: string | null | undefined) =>
          id === status.id ? target.id : (id ?? null);
        const { automation } = state;
        automation.agentStartedStatusId = repoint(
          automation.agentStartedStatusId,
        );
        automation.prOpenedStatusId = repoint(automation.prOpenedStatusId);
        automation.prMergedStatusId = repoint(automation.prMergedStatusId);
        for (const repository of state.repositories) {
          repository.intakeStatusId = repoint(repository.intakeStatusId)!;
        }
        for (const deleted of state.deletedStatuses) {
          deleted.reassignTo = repoint(deleted.reassignTo)!;
        }
        state.deletedStatuses.push({
          id: status.id,
          reassignTo: target.id,
          deletedAt: input.at,
        });
      },
    }),
  }),
});
