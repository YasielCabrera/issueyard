/**
 * The operation errors of version 1 of issueyard/initiative.
 * Each operation lists the errors it throws.
 */
import { ph } from "document-model";

export const AlreadyInitialized = ph.error("AlreadyInitialized");

export const TitleInvalid = ph.error("TitleInvalid");

export const DescriptionTooLong = ph.error("DescriptionTooLong");

export const InvalidDateRange = ph.error("InvalidDateRange");

export const StaleRevision = ph.error("StaleRevision");

export const UpdateEmpty = ph.error("UpdateEmpty");

export const UpdateTooLong = ph.error("UpdateTooLong");

export const UpdateNotFound = ph.error("UpdateNotFound");

export const NotAuthor = ph.error("NotAuthor");
