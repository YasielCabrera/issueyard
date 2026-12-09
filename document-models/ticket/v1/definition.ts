/**
 * Version 1 of the Ticket document model (03 "Ticket"). M1 declares the full
 * state, so later milestones add no state field.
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
  TicketSource,
  Tracking,
  calendarDate,
  jsonText,
} from "../../shared/types.js";

export const AgentAssignment = ph.object("AgentAssignment", {
  fields: {
    agentId: ph.OID({ required: true }),
    since: ph.DateTime({ required: true }),
    note: ph.String(),
  },
});

export const Relation = ph.object("Relation", {
  fields: {
    id: ph.OID({ required: true }),
    kind: ph.ref(RelationKind, { required: true }),
    targetTicketId: ph.PHID({ required: true }),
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
      description: "PULL_REQUEST links only: whether the PR closes the ticket.",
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

export const ticketModel = defineDocumentModel({
  id: "ticket-landia/ticket",
  name: "Ticket",
  description:
    "One per ticket: its fields, relations, links, comments, attachments, watchers, plans and GitHub link.",
  extension: ".ticket",
  version: 1,
  author: {
    name: "ticket-landia",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("TicketState", {
        fields: {
          projectId: ph.PHID({ required: true }),
          number: ph.Int(),
          formerNumbers: ph.list(ph.ref(FormerNumber, { required: true }), {
            required: true,
          }),
          source: ph.ref(TicketSource, { required: true }),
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
          agent: ph.ref(AgentAssignment),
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
        agent: null,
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
