/**
 * The operation errors of version 1 of issueyard/account.
 * Each operation lists the errors it throws.
 */
import { ph } from "document-model";

export const PreferenceInvalid = ph.error("PreferenceInvalid");

export const AlreadyInitialized = ph.error("AlreadyInitialized");

export const DuplicateMembership = ph.error("DuplicateMembership");

export const MembershipNotFound = ph.error("MembershipNotFound");
