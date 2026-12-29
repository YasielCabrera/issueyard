/**
 * The operation errors of version 1 of issueyard/view.
 * Each operation lists the errors it throws.
 */
import { ph } from "document-model";

export const AlreadyInitialized = ph.error("AlreadyInitialized");

export const NameInvalid = ph.error("NameInvalid");

export const IconInvalid = ph.error("IconInvalid");

export const FiltersInvalid = ph.error("FiltersInvalid");

export const DisplayInvalid = ph.error("DisplayInvalid");

export const NotViewOwner = ph.error("NotViewOwner");

export const AlreadyShared = ph.error("AlreadyShared");
