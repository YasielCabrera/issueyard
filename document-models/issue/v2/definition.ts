/**
 * Version 2 of the Issue document model (03 "Issue"). It replaces version 1's
 * single `agent` with `agents`, one row per agent session.
 */
import { defineDocumentModel, ph } from "document-model";
import {
  Actor,
  Assignee,
  EPOCH,
  FormerNumberReason,
  GitHubIssueState,
  LinkKind,
  LinkSource,
  Priority,
  RelationKind,
  StopReason,
  IssueSource,
  Tracking,
  calendarDate,
  jsonText,
} from "../../shared/types.js";

export const AgentSessionState = ph.enum("AgentSessionState", {
  values: ["WORKING", "FINISHED"],
});

export const AgentSession = ph.object("AgentSession", {
  description: "One agent session that works or worked on the issue.",
  fields: {
    id: ph.OID({ required: true }),
    agentId: ph.OID({
      required: true,
      description: "The paired agent: an entry of workspace.agents.",
    }),
    sessionId: ph.String({
      description: "The tool's own session or thread id, when it gave one.",
    }),
    state: ph.ref(AgentSessionState, { required: true }),
    note: ph.String(),
    tool: ph.String({
      description:
        'A known tool key, such as "claude-code", or the client name.',
    }),
    host: ph.String({ description: "The computer's name, as os.hostname()." }),
    cwd: ph.String({ description: "The folder the session works in." }),
    url: ph.URL({ description: "A link that reopens the session." }),
    startedAt: ph.DateTime({ required: true }),
    updatedAt: ph.DateTime({ required: true }),
    finishedAt: ph.DateTime(),
  },
});

export const Relation = ph.object("Relation", {
  fields: {
    id: ph.OID({ required: true }),
    kind: ph.ref(RelationKind, { required: true }),
    targetIssueId: ph.PHID({ required: true }),
    createdAt: ph.DateTime({ required: true }),
  },
});

export const Link = ph.object("Link", {
  fields: {
    id: ph.OID({ required: true }),
    kind: ph.ref(LinkKind, { required: true }),
    key: ph.String({
      required: true,
      description: 'Normalized: "github.com/acme/api#12", or a URL.',
    }),
    url: ph.URL(),
    title: ph.String(),
    state: ph.String({
      description: "Snapshot: open | closed | merged | draft | ...",
    }),
    closing: ph.Boolean({
      description: "PULL_REQUEST links only: whether the PR closes the issue.",
    }),
    source: ph.ref(LinkSource, { required: true }),
    addedBy: ph.ref(Actor, { required: true }),
    createdAt: ph.DateTime({ required: true }),
    updatedAt: ph.DateTime({ required: true }),
  },
});

export const LinkTombstone = ph.object("LinkTombstone", {
  fields: {
    kind: ph.ref(LinkKind, { required: true }),
    key: ph.String({ required: true }),
    removedAt: ph.DateTime({ required: true }),
  },
});

export const Reaction = ph.object("Reaction", {
  fields: {
    emoji: ph.String({ required: true }),
    address: ph.EthereumAddress({ required: true }),
  },
});

export const GitHubCommentLink = ph.object("GitHubCommentLink", {
  fields: {
    commentId: ph.Int({ required: true }),
    url: ph.URL({ required: true }),
    authorLogin: ph.String({ required: true }),
    syncedBodyHash: ph.String({ required: true }),
  },
});

export const Comment = ph.object("Comment", {
  fields: {
    id: ph.OID({ required: true }),
    parentId: ph.OID({ description: "Replies point at a top-level comment." }),
    body: ph.String({ required: true }),
    author: ph.ref(Actor, { required: true }),
    internal: ph.Boolean({ required: true }),
    createdAt: ph.DateTime({ required: true }),
    editedAt: ph.DateTime(),
    deletedAt: ph.DateTime(),
    redactedAt: ph.DateTime(),
    reactions: ph.list(ph.ref(Reaction, { required: true }), {
      required: true,
    }),
    github: ph.ref(GitHubCommentLink),
  },
});

export const Attachment = ph.object("Attachment", {
  fields: {
    id: ph.OID({ required: true }),
    ref: ph.AttachmentRef({ required: true }),
    name: ph.String({ required: true }),
    mimeType: ph.String({ required: true }),
    sizeBytes: ph.Int({ required: true }),
    createdAt: ph.DateTime({ required: true }),
  },
});

export const Watcher = ph.object("Watcher", {
  fields: {
    address: ph.EthereumAddress({ required: true }),
    subscribed: ph.Boolean({
      required: true,
      description: "false = explicit unsubscribe.",
    }),
  },
});

export const PlanEntry = ph.object("PlanEntry", {
  fields: {
    planId: ph.PHID({ required: true }),
    number: ph.Int({ required: true }),
    deletedAt: ph.DateTime(),
  },
});

export const FormerNumber = ph.object("FormerNumber", {
  fields: {
    projectId: ph.PHID({ required: true }),
    number: ph.Int({ required: true }),
    reason: ph.ref(FormerNumberReason, { required: true }),
  },
});

export const PublishRequest = ph.object("PublishRequest", {
  fields: {
    repositoryId: ph.OID({ required: true }),
    requestedAt: ph.DateTime({ required: true }),
  },
});

export const SyncBase = ph.object("SyncBase", {
  description: "Last values both sides agreed on.",
  fields: {
    title: ph.String({ required: true }),
    bodyHash: ph.String({ required: true }),
    labels: ph.list(ph.String({ required: true }), { required: true }),
    assignees: ph.list(ph.String({ required: true }), { required: true }),
    state: ph.ref(GitHubIssueState, { required: true }),
  },
});

export const SyncConflict = ph.object("SyncConflict", {
  fields: {
    fields: ph.list(ph.String({ required: true }), { required: true }),
    remote: jsonText({ required: true }),
    detectedAt: ph.DateTime({ required: true }),
  },
});

export const GitHubIssueLink = ph.object("GitHubIssueLink", {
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
    syncedAt: ph.DateTime({ required: true }),
    base: ph.ref(SyncBase, { required: true }),
    conflict: ph.ref(SyncConflict),
    tracking: ph.ref(Tracking, { required: true }),
    stoppedReason: ph.ref(StopReason),
  },
});

export const issueModel = defineDocumentModel({
  id: "issueyard/issue",
  name: "Issue",
  description:
    "One per issue: its fields, relations, links, comments, attachments, watchers, plans and GitHub link.",
  extension: ".issue",
  version: 2,
  author: {
    name: "issueyard",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("IssueState", {
        fields: {
          projectId: ph.PHID({ required: true }),
          number: ph.Int(),
          formerNumbers: ph.list(ph.ref(FormerNumber, { required: true }), {
            required: true,
          }),
          source: ph.ref(IssueSource, { required: true }),
          title: ph.String({ required: true }),
          description: ph.String({ required: true }),
          descriptionRevision: ph.Int({ required: true }),
          descriptionRevisionId: ph.OID({ required: true }),
          statusId: ph.OID({ required: true }),
          sortKey: ph.String({ required: true }),
          priority: ph.ref(Priority, { required: true }),
          assignees: ph.list(ph.ref(Assignee, { required: true }), {
            required: true,
          }),
          agents: ph.list(ph.ref(AgentSession, { required: true }), {
            required: true,
          }),
          labelIds: ph.list(ph.OID({ required: true }), { required: true }),
          estimate: ph.Float(),
          startDate: calendarDate(),
          dueDate: calendarDate(),
          cycleId: ph.OID(),
          initiativeId: ph.PHID(),
          parentId: ph.PHID(),
          relations: ph.list(ph.ref(Relation, { required: true }), {
            required: true,
          }),
          links: ph.list(ph.ref(Link, { required: true }), { required: true }),
          linkTombstones: ph.list(ph.ref(LinkTombstone, { required: true }), {
            required: true,
          }),
          comments: ph.list(ph.ref(Comment, { required: true }), {
            required: true,
          }),
          attachments: ph.list(ph.ref(Attachment, { required: true }), {
            required: true,
          }),
          watchers: ph.list(ph.ref(Watcher, { required: true }), {
            required: true,
          }),
          plans: ph.list(ph.ref(PlanEntry, { required: true }), {
            required: true,
          }),
          publishRequest: ph.ref(PublishRequest),
          github: ph.ref(GitHubIssueLink),
          archivedAt: ph.DateTime(),
          createdAt: ph.DateTime({ required: true }),
          createdBy: ph.ref(Actor, { required: true }),
        },
      }),
      initialValue: {
        projectId: "",
        number: null,
        formerNumbers: [],
        source: "NATIVE",
        title: "",
        description: "",
        descriptionRevision: 0,
        descriptionRevisionId: "",
        statusId: "",
        sortKey: "",
        priority: "URGENT",
        assignees: [],
        agents: [],
        labelIds: [],
        estimate: null,
        startDate: null,
        dueDate: null,
        cycleId: null,
        initiativeId: null,
        parentId: null,
        relations: [],
        links: [],
        linkTombstones: [],
        comments: [],
        attachments: [],
        watchers: [],
        plans: [],
        publishRequest: null,
        github: null,
        archivedAt: null,
        createdAt: EPOCH,
        createdBy: {
          address: null,
          appKey: null,
          label: null,
          githubLogin: null,
        },
      },
    },
  },
});
