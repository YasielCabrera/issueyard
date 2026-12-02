import { ph } from "document-model";
import { at, notImplemented } from "../../../shared/types.js";
import {
  RostersInput,
  SwitchboardIdentityInput,
  WorkspaceSettingsInput,
  workspaceModel,
} from "../definition.js";

export const workspaceDetails = workspaceModel.module("details", {
  operations: ({ global }) => ({
    initWorkspace: global({
      input: ph.input({
        fields: {
          name: ph.String({ required: true }),
          slug: ph.String({ required: true }),
          switchboard: ph.ref(SwitchboardIdentityInput, { required: true }),
          rosters: ph.ref(RostersInput, { required: true }),
          settings: ph.ref(WorkspaceSettingsInput, { required: true }),
          at: at(),
        },
      }),
      errors: {
        AlreadyInitialized: { code: "ALREADY_INITIALIZED" },
        NameInvalid: { code: "NAME_INVALID" },
        SlugInvalid: { code: "SLUG_INVALID" },
      },
      reduce: notImplemented,
    }),

    setWorkspaceName: global({
      input: ph.input({
        fields: { name: ph.String({ required: true }), at: at() },
      }),
      errors: { NameInvalid: { code: "NAME_INVALID" } },
      reduce: notImplemented,
    }),

    setWorkspaceSlug: global({
      input: ph.input({
        fields: { slug: ph.String({ required: true }), at: at() },
      }),
      errors: { SlugInvalid: { code: "SLUG_INVALID" } },
      reduce: notImplemented,
    }),

    setWorkspaceAppearance: global({
      input: ph.input({
        fields: { icon: ph.String(), color: ph.String(), at: at() },
      }),
      errors: { ColorInvalid: { code: "COLOR_INVALID" } },
      reduce: notImplemented,
    }),

    setWorkspaceSettings: global({
      input: ph.input({
        fields: {
          defaultProjectId: ph.PHID(),
          autoWatch: ph.Boolean(),
          at: at(),
        },
      }),
      reduce: notImplemented,
    }),

    setSwitchboard: global({
      input: ph.input({
        fields: {
          switchboard: ph.ref(SwitchboardIdentityInput, { required: true }),
          at: at(),
        },
      }),
      errors: { SwitchboardUnchanged: { code: "SWITCHBOARD_UNCHANGED" } },
      reduce: notImplemented,
    }),
  }),
});
