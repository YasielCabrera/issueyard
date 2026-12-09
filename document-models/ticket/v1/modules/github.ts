import { ph } from "document-model";
import {
  AssigneeInput,
  GitHubIssueState,
  StopReason,
  at,
} from "../../../shared/types.js";
import { parseJsonObject, signerOf } from "../../../shared/rules.js";
import { ticketModel } from "../definition.js";
import { ASSIGNEE_MAX, LABEL_MAX, assigneeOf, sameAssignee } from "../rules.js";

const NotLinked = { code: "NOT_LINKED" };
const CommentNotFound = { code: "COMMENT_NOT_FOUND" };
const InvalidInput = { code: "INVALID_INPUT" };

const LinkKeep = ph.enum("LinkKeep", { values: ["LOCAL", "REMOTE"] });
const ConflictKeep = ph.enum("ConflictKeep", {
  values: ["LOCAL", "REMOTE", "MERGED"],
});

const SyncBaseInput = ph.input("SyncBaseInput", {
  fields: {
    title: ph.String({ required: true }),
    bodyHash: ph.String({ required: true }),
    labels: ph.list(ph.String({ required: true }), { required: true }),
    assignees: ph.list(ph.String({ required: true }), { required: true }),
    state: ph.ref(GitHubIssueState, { required: true }),
  },
});

const SyncBasePatch = ph.input("SyncBasePatch", {
  fields: {
    title: ph.String(),
    bodyHash: ph.String(),
    labels: ph.list(ph.String({ required: true })),
    assignees: ph.list(ph.String({ required: true })),
    state: ph.ref(GitHubIssueState),
  },
});

const GitHubIssueSnapshot = ph.input("GitHubIssueSnapshot", {
  fields: {
    title: ph.String({ required: true }),
    description: ph.String({ required: true }),
    labelIds: ph.list(ph.OID({ required: true }), { required: true }),
    assignees: ph.list(ph.ref(AssigneeInput, { required: true }), {
      required: true,
    }),
    statusId: ph.OID({ required: true }),
  },
});

const TitleGuard = ph.input("TitleGuard", {
  fields: {
    value: ph.String({ required: true }),
    ifLocal: ph.String({ required: true }),
  },
});

const DescriptionGuard = ph.input("DescriptionGuard", {
  fields: {
    value: ph.String({ required: true }),
    ifRevisionId: ph.OID({ required: true }),
    revisionId: ph.OID({ required: true }),
  },
});

const StatusGuard = ph.input("StatusGuard", {
  fields: {
    statusId: ph.OID({ required: true }),
    sortKey: ph.String({ required: true }),
    ifStatusId: ph.OID({ required: true }),
  },
});

const GitHubCommentLinkInput = ph.input("GitHubCommentLinkInput", {
  fields: {
    commentId: ph.Int({ required: true }),
    url: ph.URL({ required: true }),
    authorLogin: ph.String({ required: true }),
    syncedBodyHash: ph.String({ required: true }),
  },
});

const PushedComment = ph.input("PushedComment", {
  fields: {
    id: ph.OID({ required: true }),
    github: ph.ref(GitHubCommentLinkInput, { required: true }),
  },
});

const ConflictRemoteInput = ph.input("ConflictRemoteInput", {
  fields: {
    title: ph.String(),
    description: ph.String(),
    bodyHash: ph.String(),
  },
});

const MergedFields = ph.input("MergedFields", {
  fields: { title: ph.String(), description: ph.String() },
});

type Assignee = {
  address: string | null | undefined;
  githubLogin: string | null | undefined;
};
type AssigneeRaw = {
  address?: string | null;
  githubLogin?: string | null;
};

/** Set union. Entries past `limit` are dropped, and none already present are. */
function mergeIds(
  current: readonly string[],
  add: readonly string[],
  limit: number,
): string[] {
  const next = [...current];
  for (const id of add) {
    if (next.includes(id) || next.length >= limit) continue;
    next.push(id);
  }
  return next;
}

function mergeAssignees(
  current: readonly Assignee[],
  add: readonly Assignee[],
) {
  const next = [...current];
  for (const assignee of add) {
    if (
      next.some((item) => sameAssignee(item, assignee)) ||
      next.length >= ASSIGNEE_MAX
    ) {
      continue;
    }
    next.push(assignee);
  }
  return next;
}

function parsedAssignees(raw: readonly AssigneeRaw[]): Assignee[] {
  return raw.flatMap((item) => {
    const assignee = assigneeOf(item);
    return assignee ? [assignee] : [];
  });
}

type RemoteValues = {
  title?: string;
  description?: string;
  bodyHash?: string;
};

/** `conflict.remote` holds the parsed title, description and body hash (08). */
function remoteOf(text: string | null | undefined): RemoteValues | undefined {
  const value = parseJsonObject(text);
  if (!value) return undefined;
  const remote: RemoteValues = {};
  for (const key of ["title", "description", "bodyHash"] as const) {
    const item = value[key];
    if (item == null) continue;
    if (typeof item !== "string") return undefined;
    remote[key] = item;
  }
  return remote;
}

function storedRemote(remote: {
  title?: string | null;
  description?: string | null;
  bodyHash?: string | null;
}): string {
  const value: RemoteValues = {};
  if (remote.title != null) value.title = remote.title;
  if (remote.description != null) value.description = remote.description;
  if (remote.bodyHash != null) value.bodyHash = remote.bodyHash;
  return JSON.stringify(value);
}

export const ticketGithub = ticketModel.module("github", {
  operations: ({ global }) => ({
    linkGithubIssue: global({
      input: ph.input({
        fields: {
          repositoryId: ph.OID({ required: true }),
          githubRepoId: ph.Int({ required: true }),
          owner: ph.String({ required: true }),
          name: ph.String({ required: true }),
          number: ph.Int({ required: true }),
          nodeId: ph.String({ required: true }),
          url: ph.URL({ required: true }),
          state: ph.ref(GitHubIssueState, { required: true }),
          stateReason: ph.String(),
          author: ph.String(),
          remoteUpdatedAt: ph.DateTime({ required: true }),
          base: ph.ref(SyncBaseInput, { required: true }),
          keep: ph.ref(LinkKeep, { required: true }),
          remote: ph.ref(GitHubIssueSnapshot, { required: true }),
          revisionId: ph.OID(),
          at: at(),
        },
      }),
      errors: { AlreadyLinked: { code: "ALREADY_LINKED" }, InvalidInput },
      reduce(state, input, { errors }) {
        if (state.github?.tracking === "TRACKED")
          throw new errors.AlreadyLinked();
        if (
          input.keep === "REMOTE" &&
          input.remote.description !== state.description &&
          input.revisionId == null
        ) {
          throw new errors.InvalidInput();
        }
        const incoming = input.remote.assignees.map((raw) => {
          const assignee = assigneeOf(raw);
          if (!assignee) throw new errors.InvalidInput();
          return assignee;
        });
        state.labelIds = mergeIds(
          state.labelIds,
          input.remote.labelIds,
          LABEL_MAX,
        );
        state.assignees = mergeAssignees(state.assignees, incoming);
        if (input.keep === "REMOTE") {
          state.title = input.remote.title;
          if (input.remote.description !== state.description) {
            state.description = input.remote.description;
            state.descriptionRevision += 1;
            state.descriptionRevisionId = input.revisionId!;
          }
          state.statusId = input.remote.statusId;
        }
        state.github = {
          repositoryId: input.repositoryId,
          githubRepoId: input.githubRepoId,
          owner: input.owner,
          name: input.name,
          number: input.number,
          nodeId: input.nodeId,
          url: input.url,
          state: input.state,
          stateReason: input.stateReason ?? null,
          author: input.author ?? null,
          remoteUpdatedAt: input.remoteUpdatedAt,
          syncedAt: input.at,
          base: {
            title: input.base.title,
            bodyHash: input.base.bodyHash,
            labels: [...input.base.labels],
            assignees: [...input.base.assignees],
            state: input.base.state,
          },
          conflict: null,
          tracking: "TRACKED",
          stoppedReason: null,
        };
        state.publishRequest = null;
      },
    }),

    requestPublish: global({
      input: ph.input({
        fields: { repositoryId: ph.OID({ required: true }), at: at() },
      }),
      errors: {
        AlreadyLinked: { code: "ALREADY_LINKED" },
        PublishPending: { code: "PUBLISH_PENDING" },
      },
      reduce(state, input, { errors }) {
        if (state.github != null) throw new errors.AlreadyLinked();
        if (state.publishRequest != null) throw new errors.PublishPending();
        state.publishRequest = {
          repositoryId: input.repositoryId,
          requestedAt: input.at,
        };
      },
    }),

    cancelPublish: global({
      input: ph.input({ fields: { at: at() } }),
      errors: { NoPublishPending: { code: "NO_PUBLISH_PENDING" } },
      reduce(state, _input, { errors }) {
        if (state.publishRequest == null) throw new errors.NoPublishPending();
        state.publishRequest = null;
      },
    }),

    applyRemote: global({
      input: ph.input({
        fields: {
          remoteUpdatedAt: ph.DateTime({ required: true }),
          state: ph.ref(GitHubIssueState, { required: true }),
          stateReason: ph.String(),
          owner: ph.String(),
          name: ph.String(),
          url: ph.URL(),
          title: ph.ref(TitleGuard),
          description: ph.ref(DescriptionGuard),
          status: ph.ref(StatusGuard),
          addLabelIds: ph.list(ph.OID({ required: true })),
          removeLabelIds: ph.list(ph.OID({ required: true })),
          addAssignees: ph.list(ph.ref(AssigneeInput, { required: true })),
          removeAssignees: ph.list(ph.ref(AssigneeInput, { required: true })),
          base: ph.ref(SyncBaseInput, { required: true }),
          at: at(),
        },
      }),
      errors: { NotLinked },
      reduce(state, input, { errors }) {
        const github = state.github;
        if (github == null) throw new errors.NotLinked();
        // Older than what the ticket has already accounted for: an overlap read.
        if (input.remoteUpdatedAt < github.remoteUpdatedAt) return;
        const titleHeld =
          input.title == null || state.title === input.title.ifLocal;
        const descriptionHeld =
          input.description == null ||
          state.descriptionRevisionId === input.description.ifRevisionId;
        const statusHeld =
          input.status == null || state.statusId === input.status.ifStatusId;
        if (input.title != null && titleHeld) state.title = input.title.value;
        if (input.title == null || titleHeld)
          github.base.title = input.base.title;
        if (input.description != null && descriptionHeld) {
          state.description = input.description.value;
          state.descriptionRevision += 1;
          state.descriptionRevisionId = input.description.revisionId;
        }
        if (input.description == null || descriptionHeld) {
          github.base.bodyHash = input.base.bodyHash;
        }
        if (input.status != null && statusHeld) {
          state.statusId = input.status.statusId;
          state.sortKey = input.status.sortKey;
        }
        if (input.status == null || statusHeld)
          github.base.state = input.base.state;
        const removed = new Set(input.removeLabelIds ?? []);
        state.labelIds = mergeIds(
          state.labelIds.filter((id) => !removed.has(id)),
          input.addLabelIds ?? [],
          LABEL_MAX,
        );
        const removedAssignees = parsedAssignees(input.removeAssignees ?? []);
        state.assignees = mergeAssignees(
          state.assignees.filter(
            (assignee) =>
              !removedAssignees.some((item) => sameAssignee(assignee, item)),
          ),
          parsedAssignees(input.addAssignees ?? []),
        );
        github.base.labels = [...input.base.labels];
        github.base.assignees = [...input.base.assignees];
        github.state = input.state;
        github.stateReason = input.stateReason ?? null;
        if (input.owner != null) github.owner = input.owner;
        if (input.name != null) github.name = input.name;
        if (input.url != null) github.url = input.url;
        if (titleHeld && descriptionHeld && statusHeld) {
          github.remoteUpdatedAt = input.remoteUpdatedAt;
          github.syncedAt = input.at;
        }
      },
    }),

    markPushed: global({
      input: ph.input({
        fields: {
          remoteUpdatedAt: ph.DateTime({ required: true }),
          base: ph.ref(SyncBasePatch),
          comment: ph.ref(PushedComment),
          at: at(),
        },
      }),
      errors: { NotLinked, CommentNotFound },
      reduce(state, input, { errors }) {
        const github = state.github;
        if (github == null) throw new errors.NotLinked();
        if (input.comment != null) {
          const comment = state.comments.find(
            (item) => item.id === input.comment?.id,
          );
          if (!comment) throw new errors.CommentNotFound();
          comment.github = {
            commentId: input.comment.github.commentId,
            url: input.comment.github.url,
            authorLogin: input.comment.github.authorLogin,
            syncedBodyHash: input.comment.github.syncedBodyHash,
          };
        }
        const patch = input.base;
        if (patch != null) {
          if (patch.title != null) github.base.title = patch.title;
          if (patch.bodyHash != null) github.base.bodyHash = patch.bodyHash;
          if (patch.labels != null) github.base.labels = [...patch.labels];
          if (patch.assignees != null)
            github.base.assignees = [...patch.assignees];
          if (patch.state != null) github.base.state = patch.state;
        }
        if (input.remoteUpdatedAt >= github.remoteUpdatedAt) {
          github.remoteUpdatedAt = input.remoteUpdatedAt;
        }
      },
    }),

    setConflict: global({
      input: ph.input({
        fields: {
          fields: ph.list(ph.String({ required: true }), { required: true }),
          remote: ph.ref(ConflictRemoteInput, { required: true }),
          detectedAt: ph.DateTime({ required: true }),
          at: at(),
        },
      }),
      // Shares the catalog row with MARK_PUSHED. A conflict names no comment.
      errors: { NotLinked, CommentNotFound },
      reduce(state, input, { errors }) {
        const github = state.github;
        if (github == null) throw new errors.NotLinked();
        github.conflict = {
          fields: [...input.fields],
          remote: storedRemote(input.remote),
          detectedAt: input.detectedAt,
        };
      },
    }),

    resolveConflict: global({
      input: ph.input({
        fields: {
          keep: ph.ref(ConflictKeep, { required: true }),
          merged: ph.ref(MergedFields),
          revisionId: ph.OID({ required: true }),
          at: at(),
        },
      }),
      errors: { NoConflict: { code: "NO_CONFLICT" }, InvalidInput },
      reduce(state, input, { errors }) {
        const github = state.github;
        const conflict = github?.conflict;
        if (github == null || conflict == null) throw new errors.NoConflict();
        if (input.keep === "MERGED" && input.merged == null) {
          throw new errors.InvalidInput();
        }
        const remote = remoteOf(conflict.remote);
        if (!remote) throw new errors.InvalidInput();
        const fields = new Set(conflict.fields);
        if (fields.has("title") && remote.title == null) {
          throw new errors.InvalidInput();
        }
        if (
          fields.has("description") &&
          (remote.description == null || remote.bodyHash == null)
        ) {
          throw new errors.InvalidInput();
        }
        const takeRemote = input.keep === "REMOTE";
        if (fields.has("title") && remote.title != null) {
          if (takeRemote) state.title = remote.title;
          if (input.keep === "MERGED" && input.merged?.title != null) {
            state.title = input.merged.title;
          }
          github.base.title = remote.title;
        }
        if (
          fields.has("description") &&
          remote.description != null &&
          remote.bodyHash != null
        ) {
          const next =
            input.keep === "MERGED" && input.merged?.description != null
              ? input.merged.description
              : takeRemote
                ? remote.description
                : state.description;
          if (next !== state.description) {
            state.description = next;
            state.descriptionRevision += 1;
            state.descriptionRevisionId = input.revisionId;
          }
          github.base.bodyHash = remote.bodyHash;
        }
        github.conflict = null;
      },
    }),

    stopTracking: global({
      input: ph.input({
        fields: { reason: ph.ref(StopReason, { required: true }), at: at() },
      }),
      errors: {
        NotLinked,
        AlreadyStopped: { code: "ALREADY_STOPPED" },
      },
      reduce(state, input, { errors }) {
        const github = state.github;
        if (github == null) throw new errors.NotLinked();
        if (github.tracking === "STOPPED") throw new errors.AlreadyStopped();
        github.tracking = "STOPPED";
        github.stoppedReason = input.reason;
      },
    }),

    resumeTracking: global({
      input: ph.input({
        fields: { repositoryId: ph.OID({ required: true }), at: at() },
      }),
      errors: { NotStopped: { code: "NOT_STOPPED" } },
      reduce(state, input, { errors }) {
        const github = state.github;
        if (github == null || github.tracking !== "STOPPED") {
          throw new errors.NotStopped();
        }
        github.repositoryId = input.repositoryId;
        github.tracking = "TRACKED";
        github.stoppedReason = null;
      },
    }),

    repointGithubIssue: global({
      input: ph.input({
        fields: {
          repositoryId: ph.OID({ required: true }),
          githubRepoId: ph.Int({ required: true }),
          owner: ph.String({ required: true }),
          name: ph.String({ required: true }),
          number: ph.Int({ required: true }),
          nodeId: ph.String({ required: true }),
          url: ph.URL({ required: true }),
          at: at(),
        },
      }),
      errors: { NotLinked },
      reduce(state, input, { errors }) {
        const github = state.github;
        if (github == null) throw new errors.NotLinked();
        github.repositoryId = input.repositoryId;
        github.githubRepoId = input.githubRepoId;
        github.owner = input.owner;
        github.name = input.name;
        github.number = input.number;
        github.nodeId = input.nodeId;
        github.url = input.url;
      },
    }),

    importRemoteComment: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          body: ph.String({ required: true }),
          internal: ph.Boolean({ required: true }),
          github: ph.ref(GitHubCommentLinkInput, { required: true }),
          at: at(),
        },
      }),
      // A known id is a no-op (08). The catalog row also names CommentNotFound,
      // which the edit and delete operations of this row throw.
      errors: { CommentNotFound },
      reduce(state, input, { action }) {
        if (state.comments.some((item) => item.id === input.id)) return;
        const signer = signerOf(action);
        state.comments.push({
          id: input.id,
          parentId: null,
          body: input.body,
          author: {
            address: signer.address,
            appKey: signer.appKey,
            label: null,
            githubLogin: input.github.authorLogin,
          },
          internal: input.internal,
          createdAt: input.at,
          editedAt: null,
          deletedAt: null,
          redactedAt: null,
          reactions: [],
          github: {
            commentId: input.github.commentId,
            url: input.github.url,
            authorLogin: input.github.authorLogin,
            syncedBodyHash: input.github.syncedBodyHash,
          },
        });
      },
    }),

    applyRemoteCommentEdit: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          body: ph.String({ required: true }),
          syncedBodyHash: ph.String({ required: true }),
          at: at(),
        },
      }),
      errors: { CommentNotFound },
      reduce(state, input, { errors }) {
        const comment = state.comments.find((item) => item.id === input.id);
        if (!comment?.github) throw new errors.CommentNotFound();
        comment.body = input.body;
        comment.editedAt = input.at;
        comment.github.syncedBodyHash = input.syncedBodyHash;
      },
    }),

    applyRemoteCommentDelete: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { CommentNotFound },
      reduce(state, input, { errors }) {
        const comment = state.comments.find((item) => item.id === input.id);
        if (!comment) throw new errors.CommentNotFound();
        if (comment.deletedAt != null) return;
        comment.deletedAt = input.at;
      },
    }),
  }),
});
