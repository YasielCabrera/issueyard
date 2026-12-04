/**
 * Version 1 of the Plan document model (03 "Plan"). Reducers never compute
 * anchors: the client sends the anchor it built against the body it shows.
 */
import { defineDocumentModel, ph } from "document-model";
import { Actor, EPOCH, PlanStatus, ReviewStatus } from "../../shared/types.js";

export const Quote = ph.object("Quote", {
  fields: {
    text: ph.String({ required: true }),
    prefix: ph.String({ required: true }),
    suffix: ph.String({ required: true }),
  },
});

export const SourceContext = ph.object("SourceContext", {
  fields: {
    prefix: ph.String({ required: true }),
    suffix: ph.String({ required: true }),
  },
});

export const PlanAnchor = ph.object("PlanAnchor", {
  fields: {
    quote: ph.ref(Quote),
    source: ph.String({ required: true }),
    sourceContext: ph.ref(SourceContext),
    revision: ph.Int({ required: true }),
  },
});

export const PlanComment = ph.object("PlanComment", {
  fields: {
    id: ph.OID({ required: true }),
    parentId: ph.OID(),
    anchor: ph.ref(PlanAnchor),
    body: ph.String({ required: true }),
    author: ph.ref(Actor, { required: true }),
    createdAt: ph.DateTime({ required: true }),
    resolvedAt: ph.DateTime(),
    resolvedBy: ph.ref(Actor),
    deletedAt: ph.DateTime(),
  },
});

export const QuoteInput = ph.input("QuoteInput", {
  fields: {
    text: ph.String({ required: true }),
    prefix: ph.String({ required: true }),
    suffix: ph.String({ required: true }),
  },
});

export const SourceContextInput = ph.input("SourceContextInput", {
  fields: {
    prefix: ph.String({ required: true }),
    suffix: ph.String({ required: true }),
  },
});

export const PlanAnchorInput = ph.input("PlanAnchorInput", {
  fields: {
    quote: ph.ref(QuoteInput),
    source: ph.String({ required: true }),
    sourceContext: ph.ref(SourceContextInput),
    revision: ph.Int({ required: true }),
  },
});

/** One find/replace step of UPDATE_PLAN (07 "Find/replace edits"). */
export const PlanEditInput = ph.input("PlanEditInput", {
  fields: {
    find: ph.String({ required: true }),
    replace: ph.String({ required: true }),
  },
});

/** At most 80 characters (03 "Actor"). The schema rejects a longer label. */
export const actorLabel = () => ph.String({ equals: "[\\s\\S]{0,80}" });

const noActor = {
  address: null,
  appKey: null,
  label: null,
  githubLogin: null,
};

export const planModel = defineDocumentModel({
  id: "ticket-landia/plan",
  name: "Plan",
  description:
    "One per plan, tied to its ticket: Markdown body, review status, comments and a compare-and-set revision.",
  extension: ".plan",
  version: 1,
  author: {
    name: "ticket-landia",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("PlanState", {
        fields: {
          ticketId: ph.PHID({ required: true }),
          number: ph.Int(),
          title: ph.String({ required: true }),
          body: ph.String({ required: true }),
          revision: ph.Int({ required: true }),
          revisionId: ph.OID({ required: true }),
          reviewStatus: ph.ref(ReviewStatus, { required: true }),
          status: ph.ref(PlanStatus, { required: true }),
          comments: ph.list(ph.ref(PlanComment, { required: true }), {
            required: true,
          }),
          createdBy: ph.ref(Actor, { required: true }),
          updatedBy: ph.ref(Actor, { required: true }),
          updatedAt: ph.DateTime({ required: true }),
        },
      }),
      initialValue: {
        ticketId: "",
        number: null,
        title: "",
        body: "",
        revision: 0,
        revisionId: "",
        reviewStatus: "DRAFT",
        status: "ACTIVE",
        comments: [],
        createdBy: noActor,
        updatedBy: noActor,
        updatedAt: EPOCH,
      },
    },
  },
});
