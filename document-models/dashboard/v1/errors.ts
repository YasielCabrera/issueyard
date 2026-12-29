/**
 * The operation errors of version 1 of issueyard/dashboard.
 * Each operation lists the errors it throws.
 */
import { ph } from "document-model";

export const AlreadyInitialized = ph.error("AlreadyInitialized");

export const NameInvalid = ph.error("NameInvalid");

export const IconInvalid = ph.error("IconInvalid");

export const InvalidWidgetGeometry = ph.error("InvalidWidgetGeometry");

export const TooManyWidgets = ph.error("TooManyWidgets");

export const ConfigTooLarge = ph.error("ConfigTooLarge");

export const StaleRevision = ph.error("StaleRevision");
