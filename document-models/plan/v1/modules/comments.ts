import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { actorOf, sameAddress, signerOf } from "../../../shared/rules.js";
import { PlanAnchorInput, actorLabel, planModel } from "../definition.js";

const COMMENT_MAX = 20_000;
const QUOTE_MAX = 8_000;
const SOURCE_MAX = 4_000;
const CONTEXT_MAX = 32;

const CommentNotFound = { code: "COMMENT_NOT_FOUND" };
const CommentIsReply = { code: "COMMENT_IS_REPLY" };

type Anchor = {
  quote?: { text: string; prefix: string; suffix: string } | null;
  source: string;
  sourceContext?: { prefix: string; suffix: string } | null;
  revision: number;
};

function anchorTooLong(anchor: Anchor): boolean {
  const quote = anchor.quote;
  if (
    quote != null &&
    (quote.text.length > QUOTE_MAX ||
      quote.prefix.length > CONTEXT_MAX ||
      quote.suffix.length > CONTEXT_MAX)
  ) {
    return true;
  }
  if (anchor.source.length > SOURCE_MAX) return true;
  const context = anchor.sourceContext;
  return (
    context != null &&
    (context.prefix.length > CONTEXT_MAX || context.suffix.length > CONTEXT_MAX)
  );
}

export const planComments = planModel.module("comments", {
  operations: ({ global }) => ({
    addPlanComment: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          body: ph.String({ required: true }),
          anchor: ph.ref(PlanAnchorInput),
          parentId: ph.OID(),
          actorLabel: actorLabel(),
          at: at(),
        },
      }),
      errors: {
        CommentEmpty: { code: "COMMENT_EMPTY" },
        CommentTooLong: { code: "COMMENT_TOO_LONG" },
        AnchorTooLong: { code: "ANCHOR_TOO_LONG" },
        ReplyCannotAnchor: { code: "REPLY_CANNOT_ANCHOR" },
        CommentNotFound,
      },
      reduce(state, input, { errors, action }) {
        const body = input.body.trim();
        if (body.length === 0) throw new errors.CommentEmpty();
        if (body.length > COMMENT_MAX) throw new errors.CommentTooLong();

        let parentId = input.parentId ?? null;
        if (parentId != null) {
          const parent = state.comments.find(
            (comment) => comment.id === parentId && comment.deletedAt == null,
          );
          if (!parent) throw new errors.CommentNotFound();
          if (input.anchor != null) throw new errors.ReplyCannotAnchor();
          parentId = parent.parentId ?? parent.id;
        }
        if (input.anchor != null && anchorTooLong(input.anchor)) {
          throw new errors.AnchorTooLong();
        }
        if (state.comments.some((comment) => comment.id === input.id)) return;

        const anchor = input.anchor;
        state.comments.push({
          id: input.id,
          parentId,
          anchor:
            anchor == null
              ? null
              : {
                  quote: anchor.quote ?? null,
                  source: anchor.source,
                  sourceContext: anchor.sourceContext ?? null,
                  revision: anchor.revision,
                },
          body: input.body,
          author: actorOf(action, input.actorLabel),
          createdAt: input.at,
          resolvedAt: null,
          resolvedBy: null,
          deletedAt: null,
        });
      },
    }),

    reopenPlanComment: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { CommentNotFound, CommentIsReply },
      reduce(state, input, { errors }) {
        const comment = state.comments.find(
          (item) => item.id === input.id && item.deletedAt == null,
        );
        if (!comment) throw new errors.CommentNotFound();
        if (comment.parentId != null) throw new errors.CommentIsReply();
        comment.resolvedAt = null;
        comment.resolvedBy = null;
      },
    }),

    deletePlanComment: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: {
        CommentNotFound,
        NotCommentAuthor: { code: "NOT_COMMENT_AUTHOR" },
      },
      reduce(state, input, { errors, action }) {
        const comment = state.comments.find(
          (item) => item.id === input.id && item.deletedAt == null,
        );
        if (!comment) throw new errors.CommentNotFound();
        if (!sameAddress(signerOf(action).address, comment.author.address)) {
          throw new errors.NotCommentAuthor();
        }
        const ids = new Set([comment.id]);
        if (comment.parentId == null) {
          for (const reply of state.comments) {
            if (reply.parentId === comment.id) ids.add(reply.id);
          }
        }
        for (const item of state.comments) {
          if (ids.has(item.id)) item.deletedAt ??= input.at;
        }
      },
    }),
  }),
});
