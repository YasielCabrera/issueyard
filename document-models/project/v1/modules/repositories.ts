import { ph } from "document-model";
import { SyncMode, at, calendarDate } from "../../../shared/types.js";
import { projectModel } from "../definition.js";

/** Newly imported open GitHub issues land in one of these categories (08 "Intake status"). */
const INTAKE = new Set(["BACKLOG", "UNSTARTED", "STARTED"]);

const RepositoryInput = ph.input("RepositoryInput", {
  fields: {
    id: ph.OID({ required: true }),
    host: ph.String({ required: true }),
    owner: ph.String({ required: true }),
    name: ph.String({ required: true }),
    githubRepoId: ph.Int({ required: true }),
    connectionId: ph.OID({ required: true }),
    syncMode: ph.ref(SyncMode, { required: true }),
    intakeStatusId: ph.OID({ required: true }),
    importClosedSince: calendarDate(),
    isDefault: ph.Boolean({ required: true }),
    publishNewTickets: ph.Boolean({ required: true }),
  },
});

const RepositoryNotFound = { code: "REPOSITORY_NOT_FOUND" };
const IntakeStatusInvalid = { code: "INTAKE_STATUS_INVALID" };

type Statuses = { id: string; category: string }[];

function intakeCategory(
  statuses: Statuses,
  statusId: string,
): string | undefined {
  return statuses.find((status) => status.id === statusId)?.category;
}

/** Exactly one repository is the default while any are bound (08 "Binding"). */
function makeDefault(
  repositories: { id: string; isDefault: boolean }[],
  id: string,
) {
  for (const repository of repositories)
    repository.isDefault = repository.id === id;
}

export const projectRepositories = projectModel.module("repositories", {
  operations: ({ global }) => ({
    addRepository: global({
      input: ph.input({
        fields: {
          repository: ph.ref(RepositoryInput, { required: true }),
          at: at(),
        },
      }),
      errors: {
        RepositoryTaken: { code: "REPOSITORY_TAKEN" },
        IntakeStatusInvalid,
      },
      reduce(state, input, { errors }) {
        const { repository } = input;
        if (
          state.repositories.some(
            (item) => item.githubRepoId === repository.githubRepoId,
          )
        ) {
          throw new errors.RepositoryTaken();
        }
        const category = intakeCategory(
          state.statuses,
          repository.intakeStatusId,
        );
        if (category == null || !INTAKE.has(category)) {
          throw new errors.IntakeStatusInvalid();
        }
        const first = state.repositories.length === 0;
        state.repositories.push({
          id: repository.id,
          host: repository.host,
          owner: repository.owner,
          name: repository.name,
          githubRepoId: repository.githubRepoId,
          connectionId: repository.connectionId,
          syncMode: repository.syncMode,
          intakeStatusId: repository.intakeStatusId,
          importClosedSince: repository.importClosedSince ?? null,
          isDefault: false,
          publishNewTickets: repository.publishNewTickets,
        });
        if (first || repository.isDefault)
          makeDefault(state.repositories, repository.id);
      },
    }),

    updateRepository: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          owner: ph.String(),
          name: ph.String(),
          connectionId: ph.OID(),
          syncMode: ph.ref(SyncMode),
          intakeStatusId: ph.OID(),
          importClosedSince: calendarDate(),
          isDefault: ph.Boolean(),
          publishNewTickets: ph.Boolean(),
          at: at(),
        },
      }),
      errors: { RepositoryNotFound, IntakeStatusInvalid },
      reduce(state, input, { errors }) {
        const repository = state.repositories.find(
          (item) => item.id === input.id,
        );
        if (!repository) throw new errors.RepositoryNotFound();
        if (input.intakeStatusId != null) {
          const category = intakeCategory(state.statuses, input.intakeStatusId);
          if (category == null || !INTAKE.has(category)) {
            throw new errors.IntakeStatusInvalid();
          }
          repository.intakeStatusId = input.intakeStatusId;
        }
        if (input.owner != null) repository.owner = input.owner;
        if (input.name != null) repository.name = input.name;
        if (input.connectionId != null)
          repository.connectionId = input.connectionId;
        if (input.syncMode != null) repository.syncMode = input.syncMode;
        if (input.publishNewTickets != null) {
          repository.publishNewTickets = input.publishNewTickets;
        }
        if (input.importClosedSince !== undefined) {
          repository.importClosedSince = input.importClosedSince;
        }
        if (input.isDefault === true)
          makeDefault(state.repositories, repository.id);
        else if (input.isDefault === false && repository.isDefault) {
          const other = state.repositories.find(
            (item) => item.id !== repository.id,
          );
          if (other) {
            repository.isDefault = false;
            other.isDefault = true;
          }
        }
      },
    }),

    removeRepository: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      // Shares the catalog row with UPDATE_REPOSITORY, whose changed intake
      // status is what IntakeStatusInvalid rejects. A removal has no intake.
      errors: { RepositoryNotFound, IntakeStatusInvalid },
      reduce(state, input, { errors }) {
        const index = state.repositories.findIndex(
          (item) => item.id === input.id,
        );
        if (index === -1) throw new errors.RepositoryNotFound();
        const [removed] = state.repositories.splice(index, 1);
        if (removed.isDefault && state.repositories[0]) {
          state.repositories[0].isDefault = true;
        }
        const status = state.syncStatus.findIndex(
          (item) => item.repositoryId === removed.id,
        );
        if (status !== -1) state.syncStatus.splice(status, 1);
      },
    }),

    setSyncStatus: global({
      input: ph.input({
        fields: {
          repositoryId: ph.OID({ required: true }),
          lastSyncedAt: ph.DateTime(),
          lastError: ph.String(),
          openGitHubIssueCount: ph.Int(),
          at: at(),
        },
      }),
      errors: { RepositoryNotFound },
      reduce(state, input, { errors }) {
        if (
          !state.repositories.some((item) => item.id === input.repositoryId)
        ) {
          throw new errors.RepositoryNotFound();
        }
        let row = state.syncStatus.find(
          (item) => item.repositoryId === input.repositoryId,
        );
        if (!row) {
          row = {
            repositoryId: input.repositoryId,
            lastSyncedAt: null,
            lastError: null,
            openGitHubIssueCount: null,
          };
          state.syncStatus.push(row);
        }
        if (input.lastSyncedAt !== undefined)
          row.lastSyncedAt = input.lastSyncedAt;
        if (input.lastError !== undefined) row.lastError = input.lastError;
        if (input.openGitHubIssueCount !== undefined) {
          row.openGitHubIssueCount = input.openGitHubIssueCount;
        }
      },
    }),
  }),
});
