import { ph } from "document-model";
import { PlanStatus, ReviewStatus, at } from "../../../shared/types.js";
import { actorOf } from "../../../shared/rules.js";
import { PlanEditInput, actorLabel, planModel } from "../definition.js";

const TITLE_MAX = 500;
const BODY_MAX = 100_000;
const EDIT_MAX = 50;
const TEXT_MAX = 100_000;

const InvalidInput = { code: "INVALID_INPUT" };
const TitleInvalid = { code: "TITLE_INVALID" };
const BodyTooLong = { code: "BODY_TOO_LONG" };
const StaleRevision = { code: "STALE_REVISION" };
const CommentNotFound = { code: "COMMENT_NOT_FOUND" };
const CommentIsReply = { code: "COMMENT_IS_REPLY" };

type Edit = { find: string; replace: string };

/** Occurrences at every start position, so overlaps count (07). */
function occurrences(text: string, find: string): number {
  let count = 0;
  for (let index = 0; index <= text.length - find.length; index++) {
    if (text.startsWith(find, index)) count++;
  }
  return count;
}

function applyEdits(
  body: string,
  edits: readonly Edit[],
  fail: {
    notFound: (message: string) => Error;
    ambiguous: (message: string) => Error;
  },
): string {
  let text = body;
  for (const [index, edit] of edits.entries()) {
    const found = occurrences(text, edit.find);
    const place = index + 1;
    if (found === 0) {
      throw fail.notFound(
        `Edit ${place} matched nothing: its find text is not in the plan.`,
      );
    }
    if (found > 1) {
      throw fail.ambiguous(
        `Edit ${place} matched more than once: add surrounding text to its find text so it matches once.`,
      );
    }
    const at = text.indexOf(edit.find);
    text = text.slice(0, at) + edit.replace + text.slice(at + edit.find.length);
  }
  return text;
}

export const planContent = planModel.module("content", {
  operations: ({ global }) => ({
    initPlan: global({
      input: ph.input({
        fields: {
          ticketId: ph.PHID({ required: true }),
          title: ph.String({ required: true }),
          body: ph.String({ required: true }),
          revisionId: ph.OID({ required: true }),
          actorLabel: actorLabel(),
          at: at(),
        },
      }),
      errors: {
        AlreadyInitialized: { code: "ALREADY_INITIALIZED" },
        TitleInvalid,
        BodyTooLong,
      },
      reduce(state, input, { errors, action }) {
        if (state.ticketId !== "") throw new errors.AlreadyInitialized();
        const title = input.title.trim();
        if (title.length < 1 || title.length > TITLE_MAX) {
          throw new errors.TitleInvalid();
        }
        if (input.body.length > BODY_MAX) throw new errors.BodyTooLong();
        const actor = actorOf(action, input.actorLabel);
        state.ticketId = input.ticketId;
        state.title = title;
        state.body = input.body;
        state.revision = 1;
        state.revisionId = input.revisionId;
        state.reviewStatus = "DRAFT";
        state.status = "ACTIVE";
        state.createdBy = actor;
        state.updatedBy = actor;
        state.updatedAt = input.at;
      },
    }),

    updatePlan: global({
      input: ph.input({
        fields: {
          expectedRevision: ph.Int({ required: true }),
          expectedRevisionId: ph.OID({ required: true }),
          revisionId: ph.OID(),
          title: ph.String(),
          body: ph.String(),
          edits: ph.list(ph.ref(PlanEditInput, { required: true })),
          reviewStatus: ph.ref(ReviewStatus),
          status: ph.ref(PlanStatus),
          resolveCommentIds: ph.list(ph.OID({ required: true })),
          restoredFromRevision: ph.Int(),
          actorLabel: actorLabel(),
          at: at(),
        },
      }),
      errors: {
        InvalidInput,
        PlanArchived: { code: "PLAN_ARCHIVED" },
        StaleRevision,
        EditNotFound: { code: "EDIT_NOT_FOUND" },
        EditAmbiguous: { code: "EDIT_AMBIGUOUS" },
        TitleInvalid,
        BodyTooLong,
        CommentNotFound,
        CommentIsReply,
      },
      reduce(state, input, { errors, action }) {
        const edits = input.edits ?? null;
        const editsSet = edits !== null;
        const titleSet = typeof input.title === "string";
        const bodySet = typeof input.body === "string";
        if (bodySet && editsSet) {
          throw new errors.InvalidInput("Send a new body or edits, not both.");
        }
        if (
          state.status === "ARCHIVED" &&
          (titleSet || bodySet || editsSet) &&
          input.status !== "ACTIVE"
        ) {
          throw new errors.PlanArchived();
        }

        const stale =
          input.expectedRevision !== state.revision ||
          input.expectedRevisionId !== state.revisionId;
        if (
          stale &&
          state.reviewStatus === "DRAFT" &&
          input.reviewStatus === "READY"
        ) {
          throw new errors.StaleRevision();
        }
        if (stale && edits !== null && edits.length > 0) {
          throw new errors.StaleRevision();
        }

        const givenTitle = input.title;
        let title = state.title;
        if (typeof givenTitle === "string") {
          title = givenTitle.trim();
          if (title.length < 1 || title.length > TITLE_MAX) {
            throw new errors.TitleInvalid();
          }
        }
        const givenBody = input.body;
        let body = state.body;
        if (typeof givenBody === "string") {
          if (givenBody.length > BODY_MAX) throw new errors.BodyTooLong();
          body = givenBody;
        }
        if (edits !== null) {
          if (edits.length < 1 || edits.length > EDIT_MAX) {
            throw new errors.InvalidInput();
          }
          for (const edit of edits) {
            if (
              edit.find.length < 1 ||
              edit.find.length > TEXT_MAX ||
              edit.replace.length > TEXT_MAX
            ) {
              throw new errors.InvalidInput();
            }
          }
          body = applyEdits(state.body, edits, {
            notFound: (message) => new errors.EditNotFound(message),
            ambiguous: (message) => new errors.EditAmbiguous(message),
          });
          if (body.length > BODY_MAX) throw new errors.BodyTooLong();
        }

        const contentChanges = title !== state.title || body !== state.body;
        if (stale && contentChanges) throw new errors.StaleRevision();
        const revisionId = input.revisionId;

        const resolveIds = input.resolveCommentIds ?? [];
        if (resolveIds.length > 100) throw new errors.InvalidInput();
        const toResolve = [];
        for (const id of resolveIds) {
          const comment = state.comments.find(
            (item) => item.id === id && item.deletedAt == null,
          );
          if (!comment) throw new errors.CommentNotFound();
          if (comment.parentId != null) throw new errors.CommentIsReply();
          toResolve.push(comment);
        }

        const actor = actorOf(action, input.actorLabel);
        if (contentChanges) {
          if (revisionId == null) throw new errors.InvalidInput();
          state.title = title;
          state.body = body;
          state.revision += 1;
          state.revisionId = revisionId;
        }
        for (const comment of toResolve) {
          if (comment.resolvedAt == null) {
            comment.resolvedAt = input.at;
            comment.resolvedBy = actor;
          }
        }
        const statusChanges =
          input.status != null && input.status !== state.status;
        const reviewChanges =
          input.reviewStatus != null &&
          input.reviewStatus !== state.reviewStatus;
        if (input.status != null) state.status = input.status;
        if (input.reviewStatus != null) state.reviewStatus = input.reviewStatus;
        if (contentChanges || statusChanges || reviewChanges) {
          state.updatedBy = actor;
          state.updatedAt = input.at;
        }
      },
    }),

    assignPlanNumber: global({
      input: ph.input({
        fields: { number: ph.Int({ required: true }), at: at() },
      }),
      errors: { NumberAlreadyAssigned: { code: "NUMBER_ALREADY_ASSIGNED" } },
      reduce(state, input, { errors }) {
        if (state.number != null) throw new errors.NumberAlreadyAssigned();
        state.number = input.number;
      },
    }),
  }),
});
