import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import {
  ACTOR_LABEL_MAX,
  actorOf,
  sameAddress,
  signerOf,
} from "../../../shared/rules.js";
import { ticketModel } from "../definition.js";

const COMMENT_MAX = 20_000;

/** 05 "Comments": any single emoji. */
function isOneEmoji(value: string) {
  const graphemes = [
    ...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(value),
  ];
  return (
    graphemes.length === 1 &&
    /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(value)
  );
}

type Comments = {
  id: string;
  deletedAt?: string | null;
  redactedAt?: string | null;
}[];

/** A comment that can still change: neither deleted nor redacted. */
const liveComment = <T extends Comments[number]>(comments: T[], id: string) =>
  comments.find(
    (c) => c.id === id && c.deletedAt == null && c.redactedAt == null,
  );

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
      reduce(state, input, { errors, action }) {
        if (input.body.trim().length === 0) throw new errors.CommentEmpty();
        if (input.body.trim().length > COMMENT_MAX) {
          throw new errors.CommentTooLong();
        }
        if (input.parentId != null) {
          const parent = state.comments.find((c) => c.id === input.parentId);
          if (!parent) throw new errors.CommentNotFound();
          if (parent.parentId != null) throw new errors.ReplyDepth();
        }
        if ((input.actorLabel?.length ?? 0) > ACTOR_LABEL_MAX) {
          throw new errors.InvalidInput();
        }
        if (state.comments.some((c) => c.id === input.id)) return;
        state.comments.push({
          id: input.id,
          parentId: input.parentId ?? null,
          body: input.body,
          author: actorOf(action, input.actorLabel),
          internal: input.internal,
          createdAt: input.at,
          editedAt: null,
          deletedAt: null,
          redactedAt: null,
          reactions: [],
          github: null,
        });
      },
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
      reduce(state, input, { errors, action }) {
        const comment = liveComment(state.comments, input.id);
        if (!comment) throw new errors.CommentNotFound();
        if (!sameAddress(signerOf(action).address, comment.author.address)) {
          throw new errors.NotCommentAuthor();
        }
        if (input.body.trim().length === 0) throw new errors.CommentEmpty();
        if (input.body.trim().length > COMMENT_MAX) {
          throw new errors.CommentTooLong();
        }
        comment.body = input.body;
        comment.editedAt = input.at;
      },
    }),

    deleteComment: global({
      input: idInput(),
      errors: { CommentNotFound, NotCommentAuthor },
      reduce(state, input, { errors, action }) {
        const comment = state.comments.find((c) => c.id === input.id);
        if (!comment) throw new errors.CommentNotFound();
        if (comment.deletedAt != null || comment.redactedAt != null) return;
        if (!sameAddress(signerOf(action).address, comment.author.address)) {
          throw new errors.NotCommentAuthor();
        }
        comment.deletedAt = input.at;
      },
    }),

    redactComment: global({
      input: idInput(),
      errors: { CommentNotFound },
      reduce(state, input, { errors }) {
        const comment = state.comments.find((c) => c.id === input.id);
        if (!comment) throw new errors.CommentNotFound();
        if (comment.redactedAt != null) return;
        comment.body = "[redacted]";
        comment.redactedAt = input.at;
      },
    }),

    addReaction: global({
      input: reactionInput(),
      errors: { CommentNotFound, InvalidInput },
      reduce(state, input, { errors, action }) {
        const comment = liveComment(state.comments, input.id);
        if (!comment) throw new errors.CommentNotFound();
        const { address } = signerOf(action);
        if (address === null || !isOneEmoji(input.emoji)) {
          throw new errors.InvalidInput();
        }
        const present = comment.reactions.some(
          (r) => r.emoji === input.emoji && r.address === address,
        );
        if (!present) comment.reactions.push({ emoji: input.emoji, address });
      },
    }),

    removeReaction: global({
      input: reactionInput(),
      errors: { CommentNotFound },
      reduce(state, input, { errors, action }) {
        const comment = liveComment(state.comments, input.id);
        if (!comment) throw new errors.CommentNotFound();
        const { address } = signerOf(action);
        comment.reactions = comment.reactions.filter(
          (r) => !(r.emoji === input.emoji && r.address === address),
        );
      },
    }),
  }),
});
