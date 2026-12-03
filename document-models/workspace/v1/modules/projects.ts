import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { ProjectEntryInput, workspaceModel } from "../definition.js";

type Entry = { id: string; key?: string | null; restricted: boolean };

/** Another non-restricted entry holds `key`, compared without case. */
const keyTaken = (entries: readonly Entry[], key: string, exceptId: string) =>
  entries.some(
    (e) =>
      e.id !== exceptId &&
      !e.restricted &&
      e.key != null &&
      e.key.toLowerCase() === key.toLowerCase(),
  );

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
      reduce(state, input, { errors }) {
        const { entry } = input;
        const duplicate = state.projects.some(
          (p) => p.id === entry.id || p.projectId === entry.projectId,
        );
        if (duplicate) throw new errors.DuplicateProject();
        if (
          !entry.restricted &&
          entry.key != null &&
          keyTaken(state.projects, entry.key, entry.id)
        ) {
          throw new errors.DuplicateKey();
        }
        state.projects.push({
          id: entry.id,
          projectId: entry.projectId,
          key: entry.restricted ? null : (entry.key ?? null),
          driveId: entry.driveId,
          restricted: entry.restricted,
          rosterId: entry.rosterId ?? null,
          archived: entry.archived,
        });
      },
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
      reduce(state, input, { errors }) {
        const entry = state.projects.find((p) => p.id === input.id);
        if (!entry) throw new errors.EntryNotFound();
        if (
          input.key != null &&
          !entry.restricted &&
          keyTaken(state.projects, input.key, entry.id)
        ) {
          throw new errors.DuplicateKey();
        }
        if (input.key != null && !entry.restricted) entry.key = input.key;
        if (input.archived != null) entry.archived = input.archived;
      },
    }),
  }),
});
