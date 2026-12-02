import { ph } from "document-model";
import { at, notImplemented } from "../../../shared/types.js";
import { projectModel } from "../definition.js";

const labelFields = () => ({
  id: ph.OID({ required: true }),
  name: ph.String({ required: true }),
  color: ph.String({ required: true }),
  groupId: ph.OID(),
  description: ph.String(),
  at: at(),
});

const groupFields = () => ({
  id: ph.OID({ required: true }),
  name: ph.String({ required: true }),
  color: ph.String({ required: true }),
  at: at(),
});

export const projectLabels = projectModel.module("labels", {
  operations: ({ global }) => ({
    createLabel: global({
      input: ph.input({ fields: labelFields() }),
      errors: {
        LabelNameTaken: { code: "LABEL_NAME_TAKEN" },
        LabelInvalid: { code: "LABEL_INVALID" },
        GroupNotFound: { code: "GROUP_NOT_FOUND" },
      },
      reduce: notImplemented,
    }),

    updateLabel: global({
      input: ph.input({ fields: labelFields() }),
      errors: {
        LabelNotFound: { code: "LABEL_NOT_FOUND" },
        LabelNameTaken: { code: "LABEL_NAME_TAKEN" },
        LabelInvalid: { code: "LABEL_INVALID" },
        GroupNotFound: { code: "GROUP_NOT_FOUND" },
      },
      reduce: notImplemented,
    }),

    deleteLabel: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { LabelNotFound: { code: "LABEL_NOT_FOUND" } },
      reduce: notImplemented,
    }),

    createLabelGroup: global({
      input: ph.input({ fields: groupFields() }),
      errors: {
        GroupNameTaken: { code: "GROUP_NAME_TAKEN" },
        LabelInvalid: { code: "LABEL_INVALID" },
      },
      reduce: notImplemented,
    }),

    updateLabelGroup: global({
      input: ph.input({ fields: groupFields() }),
      errors: {
        GroupNotFound: { code: "GROUP_NOT_FOUND" },
        GroupNameTaken: { code: "GROUP_NAME_TAKEN" },
        LabelInvalid: { code: "LABEL_INVALID" },
      },
      reduce: notImplemented,
    }),

    deleteLabelGroup: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { GroupNotFound: { code: "GROUP_NOT_FOUND" } },
      reduce: notImplemented,
    }),
  }),
});
