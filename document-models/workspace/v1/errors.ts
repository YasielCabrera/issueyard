/**
 * The operation errors of version 1 of issueyard/workspace.
 * Each operation lists the errors it throws.
 */
import { ph } from "document-model";

export const DuplicateAgentKey = ph.error("DuplicateAgentKey");

export const AgentNotFound = ph.error("AgentNotFound");

export const AlreadyInitialized = ph.error("AlreadyInitialized");

export const NameInvalid = ph.error("NameInvalid");

export const SlugInvalid = ph.error("SlugInvalid");

export const ColorInvalid = ph.error("ColorInvalid");

export const IconInvalid = ph.error("IconInvalid");

export const SwitchboardUnchanged = ph.error("SwitchboardUnchanged");

export const MemberNotFound = ph.error("MemberNotFound");

export const DuplicateConnection = ph.error("DuplicateConnection");

export const ConnectionNotFound = ph.error("ConnectionNotFound");

export const HandleInvalid = ph.error("HandleInvalid");

export const DuplicateHandle = ph.error("DuplicateHandle");

export const DuplicateKey = ph.error("DuplicateKey");

export const DuplicateProject = ph.error("DuplicateProject");

export const EntryNotFound = ph.error("EntryNotFound");
