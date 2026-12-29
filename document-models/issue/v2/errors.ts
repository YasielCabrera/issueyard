/**
 * The operation errors of version 2 of issueyard/issue.
 * Each operation lists the errors it throws.
 */
import { ph } from "document-model";

export const AttachmentLimit = ph.error("AttachmentLimit");

export const AttachmentTooLarge = ph.error("AttachmentTooLarge");

export const AttachmentEmpty = ph.error("AttachmentEmpty");

export const CommentEmpty = ph.error("CommentEmpty");

export const CommentTooLong = ph.error("CommentTooLong");

export const CommentNotFound = ph.error("CommentNotFound");

export const ReplyDepth = ph.error("ReplyDepth");

export const InvalidInput = ph.error("InvalidInput");

export const NotCommentAuthor = ph.error("NotCommentAuthor");

export const AlreadyInitialized = ph.error("AlreadyInitialized");

export const TitleInvalid = ph.error("TitleInvalid");

export const DescriptionTooLong = ph.error("DescriptionTooLong");

export const SortKeyInvalid = ph.error("SortKeyInvalid");

export const AssigneeInvalid = ph.error("AssigneeInvalid");

export const AssigneeLimit = ph.error("AssigneeLimit");

export const LabelLimit = ph.error("LabelLimit");

export const EstimateInvalid = ph.error("EstimateInvalid");

export const DatesOutOfOrder = ph.error("DatesOutOfOrder");

export const StaleRevision = ph.error("StaleRevision");

export const DuplicateId = ph.error("DuplicateId");

export const AlreadyArchived = ph.error("AlreadyArchived");

export const NotArchived = ph.error("NotArchived");

export const AlreadyLinked = ph.error("AlreadyLinked");

export const PublishPending = ph.error("PublishPending");

export const NoPublishPending = ph.error("NoPublishPending");

export const NotLinked = ph.error("NotLinked");

export const NoConflict = ph.error("NoConflict");

export const AlreadyStopped = ph.error("AlreadyStopped");

export const NotStopped = ph.error("NotStopped");

export const LinkTombstoned = ph.error("LinkTombstoned");

export const NumberAlreadyAssigned = ph.error("NumberAlreadyAssigned");

export const ProjectMismatch = ph.error("ProjectMismatch");

export const NumberMismatch = ph.error("NumberMismatch");

export const DuplicatePlanNumber = ph.error("DuplicatePlanNumber");

export const PlanNotFound = ph.error("PlanNotFound");
