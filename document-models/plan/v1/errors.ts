/**
 * The operation errors of version 1 of issueyard/plan.
 * Each operation lists the errors it throws.
 */
import { ph } from "document-model";

export const CommentEmpty = ph.error("CommentEmpty");

export const CommentTooLong = ph.error("CommentTooLong");

export const AnchorTooLong = ph.error("AnchorTooLong");

export const ReplyCannotAnchor = ph.error("ReplyCannotAnchor");

export const CommentNotFound = ph.error("CommentNotFound");

export const CommentIsReply = ph.error("CommentIsReply");

export const NotCommentAuthor = ph.error("NotCommentAuthor");

export const AlreadyInitialized = ph.error("AlreadyInitialized");

export const TitleInvalid = ph.error("TitleInvalid");

export const BodyTooLong = ph.error("BodyTooLong");

export const InvalidInput = ph.error("InvalidInput");

export const PlanArchived = ph.error("PlanArchived");

export const StaleRevision = ph.error("StaleRevision");

export const EditNotFound = ph.error("EditNotFound");

export const EditAmbiguous = ph.error("EditAmbiguous");

export const NumberAlreadyAssigned = ph.error("NumberAlreadyAssigned");
