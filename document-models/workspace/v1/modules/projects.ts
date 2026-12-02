import { ph } from "document-model";
import { at, notImplemented } from "../../../shared/types.js";
import { ProjectEntryInput, workspaceModel } from "../definition.js";

export const workspaceProjects = workspaceModel.module("projects", {
  operations: ({ global }) => ({
    registerProject: global({
      input: ph.input({
        fields: {
          entry: ph.ref(ProjectEntryInput, { required: true }),
          at: at(),
        },
      }),
      errors: {
        DuplicateKey: { code: "DUPLICATE_KEY" },
        DuplicateProject: { code: "DUPLICATE_PROJECT" },
      },
      reduce: notImplemented,
    }),

    updateProjectEntry: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          key: ph.String(),
          archived: ph.Boolean(),
          at: at(),
        },
      }),
      errors: {
        EntryNotFound: { code: "ENTRY_NOT_FOUND" },
        DuplicateKey: { code: "DUPLICATE_KEY" },
      },
      reduce: notImplemented,
    }),
  }),
});
