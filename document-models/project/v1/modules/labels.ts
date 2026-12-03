import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { isHexColor, trimmedLengthWithin } from "../../../shared/rules.js";
import { projectModel } from "../definition.js";
import { LABEL_DESCRIPTION_MAX, LABEL_NAME_MAX, sameName } from "../rules.js";

/** 05 "Labels": name 1 to 50 characters, a hex color. */
const isNamedColor = (input: { name: string; color: string }) =>
  trimmedLengthWithin(input.name, 1, LABEL_NAME_MAX) && isHexColor(input.color);

const isLabel = (input: {
  name: string;
  color: string;
  description?: string | null;
}) =>
  isNamedColor(input) &&
  (input.description?.length ?? 0) <= LABEL_DESCRIPTION_MAX;

const labelOf = (input: {
  id: string;
  name: string;
  color: string;
  groupId?: string | null;
  description?: string | null;
}) => ({
  id: input.id,
  name: input.name.trim(),
  color: input.color,
  groupId: input.groupId ?? null,
  description: input.description ?? null,
});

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
      reduce(state, input, { errors }) {
        if (!isLabel(input)) throw new errors.LabelInvalid();
        if (state.labels.some((l) => sameName(l.name, input.name))) {
          throw new errors.LabelNameTaken();
        }
        if (
          input.groupId != null &&
          !state.labelGroups.some((g) => g.id === input.groupId)
        ) {
          throw new errors.GroupNotFound();
        }
        state.labels.push(labelOf(input));
      },
    }),

    updateLabel: global({
      input: ph.input({ fields: labelFields() }),
      errors: {
        LabelNotFound: { code: "LABEL_NOT_FOUND" },
        LabelNameTaken: { code: "LABEL_NAME_TAKEN" },
        LabelInvalid: { code: "LABEL_INVALID" },
        GroupNotFound: { code: "GROUP_NOT_FOUND" },
      },
      reduce(state, input, { errors }) {
        const index = state.labels.findIndex((l) => l.id === input.id);
        if (index === -1) throw new errors.LabelNotFound();
        if (!isLabel(input)) throw new errors.LabelInvalid();
        const taken = state.labels.some(
          (l) => l.id !== input.id && sameName(l.name, input.name),
        );
        if (taken) throw new errors.LabelNameTaken();
        if (
          input.groupId != null &&
          !state.labelGroups.some((g) => g.id === input.groupId)
        ) {
          throw new errors.GroupNotFound();
        }
        state.labels[index] = labelOf(input);
      },
    }),

    deleteLabel: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { LabelNotFound: { code: "LABEL_NOT_FOUND" } },
      reduce(state, input, { errors }) {
        if (!state.labels.some((l) => l.id === input.id)) {
          throw new errors.LabelNotFound();
        }
        state.labels = state.labels.filter((l) => l.id !== input.id);
      },
    }),

    createLabelGroup: global({
      input: ph.input({ fields: groupFields() }),
      errors: {
        GroupNameTaken: { code: "GROUP_NAME_TAKEN" },
        LabelInvalid: { code: "LABEL_INVALID" },
      },
      reduce(state, input, { errors }) {
        if (!isNamedColor(input)) throw new errors.LabelInvalid();
        if (state.labelGroups.some((g) => sameName(g.name, input.name))) {
          throw new errors.GroupNameTaken();
        }
        state.labelGroups.push({
          id: input.id,
          name: input.name.trim(),
          color: input.color,
        });
      },
    }),

    updateLabelGroup: global({
      input: ph.input({ fields: groupFields() }),
      errors: {
        GroupNotFound: { code: "GROUP_NOT_FOUND" },
        GroupNameTaken: { code: "GROUP_NAME_TAKEN" },
        LabelInvalid: { code: "LABEL_INVALID" },
      },
      reduce(state, input, { errors }) {
        const group = state.labelGroups.find((g) => g.id === input.id);
        if (!group) throw new errors.GroupNotFound();
        if (!isNamedColor(input)) throw new errors.LabelInvalid();
        const taken = state.labelGroups.some(
          (g) => g.id !== input.id && sameName(g.name, input.name),
        );
        if (taken) throw new errors.GroupNameTaken();
        group.name = input.name.trim();
        group.color = input.color;
      },
    }),

    deleteLabelGroup: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { GroupNotFound: { code: "GROUP_NOT_FOUND" } },
      reduce(state, input, { errors }) {
        if (!state.labelGroups.some((g) => g.id === input.id)) {
          throw new errors.GroupNotFound();
        }
        state.labelGroups = state.labelGroups.filter((g) => g.id !== input.id);
        for (const label of state.labels) {
          if (label.groupId === input.id) label.groupId = null;
        }
      },
    }),
  }),
});
