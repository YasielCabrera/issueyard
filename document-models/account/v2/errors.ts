/**
 * The operation errors of version 2 of issueyard/account.
 * Each operation lists the errors it throws.
 */
import { ph } from "document-model";

export const DuplicateDevice = ph.error("DuplicateDevice");

export const DeviceNotFound = ph.error("DeviceNotFound");

export const PreferenceInvalid = ph.error("PreferenceInvalid");

export const AlreadyInitialized = ph.error("AlreadyInitialized");

export const DuplicateMembership = ph.error("DuplicateMembership");

export const MembershipNotFound = ph.error("MembershipNotFound");
