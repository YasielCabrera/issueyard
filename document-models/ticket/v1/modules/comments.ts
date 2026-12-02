import { ph } from "document-model";
import { at, notImplemented } from "../../../shared/types.js";
import { ticketModel } from "../definition.js";

const CommentNotFound = { code: "COMMENT_NOT_FOUND" };
const CommentEmpty = { code: "COMMENT_EMPTY" };
const CommentTooLong = { code: "COMMENT_TOO_LONG" };
const NotCommentAuthor = { code: "NOT_COMMENT_AUTHOR" };
const InvalidInput = { code: "INVALID_INPUT" };

const idInput = () =>
  ph.input({ fields: { id: ph.OID({ required: true }), at: at() } });

const reactionInput = () =>
  ph.input({
    fields: {
      id: ph.OID({ required: true }),
      emoji: ph.String({ required: true }),
      at: at(),
    },
  });

export const ticketComments = ticketModel.module("comments", {
  operations: ({ global }) => ({
    addComment: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          body: ph.String({ required: true }),
          parentId: ph.OID(),
          internal: ph.Boolean({ required: true }),
          actorLabel: ph.String(),
          at: at(),
        },
      }),
      errors: {
        CommentEmpty,
        CommentTooLong,
        CommentNotFound,
        ReplyDepth: { code: "REPLY_DEPTH" },
        InvalidInput,
      },
      reduce: notImplemented,
    }),

    editComment: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          body: ph.String({ required: true }),
          at: at(),
        },
      }),
      errors: {
        CommentNotFound,
        NotCommentAuthor,
        CommentEmpty,
        CommentTooLong,
      },
      reduce: notImplemented,
    }),

    deleteComment: global({
      input: idInput(),
      errors: { CommentNotFound, NotCommentAuthor },
      reduce: notImplemented,
    }),

    redactComment: global({
      input: idInput(),
      errors: { CommentNotFound },
      reduce: notImplemented,
    }),

    addReaction: global({
      input: reactionInput(),
      errors: { CommentNotFound, InvalidInput },
      reduce: notImplemented,
    }),

    removeReaction: global({
      input: reactionInput(),
      errors: { CommentNotFound },
      reduce: notImplemented,
    }),
  }),
});
