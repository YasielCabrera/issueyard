import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import {
  isHexColor,
  isTileIcon,
  normalizeAddress,
  trimmedLengthWithin,
} from "../../../shared/rules.js";
import {
  DAYS_MAX,
  DESCRIPTION_MAX,
  NAME_MAX,
  isProjectKey,
  isStatusSet,
} from "../rules.js";
import {
  ProjectAutomationInput,
  ProjectFeaturesInput,
  StatusInput,
  projectModel,
} from "../definition.js";

export const projectDetails = projectModel.module("details", {
  operations: ({ global }) => ({
    initProject: global({
      input: ph.input({
        fields: {
          workspaceId: ph.PHID({ required: true }),
          key: ph.String({ required: true }),
          name: ph.String({ required: true }),
          restricted: ph.Boolean({ required: true }),
          rosterId: ph.PHID(),
          statuses: ph.list(ph.ref(StatusInput, { required: true }), {
            required: true,
          }),
          features: ph.ref(ProjectFeaturesInput, { required: true }),
          automation: ph.ref(ProjectAutomationInput, { required: true }),
          at: at(),
        },
      }),
      errors: {
        AlreadyInitialized: { code: "ALREADY_INITIALIZED" },
        KeyInvalid: { code: "KEY_INVALID" },
        NameInvalid: { code: "NAME_INVALID" },
        StatusSetInvalid: { code: "STATUS_SET_INVALID" },
      },
      reduce(state, input, { errors }) {
        if (state.name !== "") throw new errors.AlreadyInitialized();
        if (!isProjectKey(input.key)) throw new errors.KeyInvalid();
        if (!trimmedLengthWithin(input.name, 1, NAME_MAX)) {
          throw new errors.NameInvalid();
        }
        if (!isStatusSet(input.statuses)) throw new errors.StatusSetInvalid();
        state.workspaceId = input.workspaceId;
        state.key = input.key;
        state.name = input.name.trim();
        state.restricted = input.restricted;
        state.rosterId = input.rosterId ?? null;
        state.statuses = input.statuses.map((s) => ({
          ...s,
          name: s.name.trim(),
          closeReason: s.closeReason ?? null,
        }));
        state.features = input.features;
        state.automation = {
          ...input.automation,
          agentStartedStatusId: input.automation.agentStartedStatusId ?? null,
          prOpenedStatusId: input.automation.prOpenedStatusId ?? null,
          prMergedStatusId: input.automation.prMergedStatusId ?? null,
        };
      },
    }),

    setProjectDetails: global({
      input: ph.input({
        fields: {
          name: ph.String(),
          description: ph.String(),
          icon: ph.String(),
          color: ph.String(),
          leadAddress: ph.EthereumAddress(),
          at: at(),
        },
      }),
      errors: {
        NameInvalid: { code: "NAME_INVALID" },
        DescriptionTooLong: { code: "DESCRIPTION_TOO_LONG" },
        ColorInvalid: { code: "COLOR_INVALID" },
        IconInvalid: { code: "ICON_INVALID" },
      },
      reduce(state, input, { errors }) {
        if (
          input.name != null &&
          !trimmedLengthWithin(input.name, 1, NAME_MAX)
        ) {
          throw new errors.NameInvalid();
        }
        if ((input.description?.length ?? 0) > DESCRIPTION_MAX) {
          throw new errors.DescriptionTooLong();
        }
        if (input.color != null && !isHexColor(input.color)) {
          throw new errors.ColorInvalid();
        }
        if (input.icon != null && !isTileIcon(input.icon)) {
          throw new errors.IconInvalid();
        }
        if (input.name != null) state.name = input.name.trim();
        if (input.description !== undefined) {
          state.description = input.description;
        }
        if (input.icon !== undefined) state.icon = input.icon;
        if (input.color !== undefined) state.color = input.color;
        if (input.leadAddress !== undefined) {
          state.leadAddress =
            input.leadAddress === null
              ? null
              : normalizeAddress(input.leadAddress);
        }
      },
    }),

    setProjectKey: global({
      input: ph.input({
        fields: { key: ph.String({ required: true }), at: at() },
      }),
      errors: {
        KeyInvalid: { code: "KEY_INVALID" },
        KeyFixed: { code: "KEY_FIXED" },
      },
      reduce(state, input, { errors }) {
        if (!isProjectKey(input.key)) throw new errors.KeyInvalid();
        if (state.numberFloor > 0) throw new errors.KeyFixed();
        state.key = input.key;
      },
    }),

    setFeatures: global({
      input: ph.input({
        fields: {
          features: ph.ref(ProjectFeaturesInput, { required: true }),
          at: at(),
        },
      }),
      reduce(state, input) {
        state.features = input.features;
      },
    }),

    archiveProject: global({
      input: ph.input({ fields: { at: at() } }),
      errors: { AlreadyArchived: { code: "ALREADY_ARCHIVED" } },
      reduce(state, input, { errors }) {
        if (state.archivedAt != null) throw new errors.AlreadyArchived();
        state.archivedAt = input.at;
      },
    }),

    restoreProject: global({
      input: ph.input({ fields: { at: at() } }),
      errors: { NotArchived: { code: "NOT_ARCHIVED" } },
      reduce(state, _input, { errors }) {
        if (state.archivedAt == null) throw new errors.NotArchived();
        state.archivedAt = null;
      },
    }),

    setAutomation: global({
      input: ph.input({
        fields: {
          automation: ph.ref(ProjectAutomationInput, { required: true }),
          at: at(),
        },
      }),
      errors: {
        StatusNotFound: { code: "STATUS_NOT_FOUND" },
        DaysInvalid: { code: "DAYS_INVALID" },
      },
      reduce(state, input, { errors }) {
        const { automation } = input;
        const targets = [
          automation.agentStartedStatusId,
          automation.prOpenedStatusId,
          automation.prMergedStatusId,
        ];
        const known = (id: string | null | undefined) =>
          id == null || state.statuses.some((s) => s.id === id);
        if (!targets.every(known)) throw new errors.StatusNotFound();
        const days = [
          automation.autoArchive.completedDays,
          automation.autoArchive.canceledDays,
        ];
        if (!days.every((d) => d >= 0 && d <= DAYS_MAX)) {
          throw new errors.DaysInvalid();
        }
        state.automation = {
          ...automation,
          agentStartedStatusId: automation.agentStartedStatusId ?? null,
          prOpenedStatusId: automation.prOpenedStatusId ?? null,
          prMergedStatusId: automation.prMergedStatusId ?? null,
        };
      },
    }),
  }),
});
