import { ph } from "document-model";
import { at, notImplemented } from "../../../shared/types.js";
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
      reduce: notImplemented,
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
      },
      reduce: notImplemented,
    }),

    setProjectKey: global({
      input: ph.input({
        fields: { key: ph.String({ required: true }), at: at() },
      }),
      errors: {
        KeyInvalid: { code: "KEY_INVALID" },
        KeyFixed: { code: "KEY_FIXED" },
      },
      reduce: notImplemented,
    }),

    setFeatures: global({
      input: ph.input({
        fields: {
          features: ph.ref(ProjectFeaturesInput, { required: true }),
          at: at(),
        },
      }),
      reduce: notImplemented,
    }),

    archiveProject: global({
      input: ph.input({ fields: { at: at() } }),
      errors: { AlreadyArchived: { code: "ALREADY_ARCHIVED" } },
      reduce: notImplemented,
    }),

    restoreProject: global({
      input: ph.input({ fields: { at: at() } }),
      errors: { NotArchived: { code: "NOT_ARCHIVED" } },
      reduce: notImplemented,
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
      reduce: notImplemented,
    }),
  }),
});
