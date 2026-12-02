import { ph } from "document-model";
import {
  CloseReason,
  StatusCategory,
  at,
  notImplemented,
} from "../../../shared/types.js";
import { projectModel } from "../definition.js";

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
      reduce: notImplemented,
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
      reduce: notImplemented,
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
      reduce: notImplemented,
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
      reduce: notImplemented,
    }),
  }),
});
