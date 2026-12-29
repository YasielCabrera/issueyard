/**
 * The operation errors of version 1 of issueyard/project.
 * Each operation lists the errors it throws.
 */
import { ph } from "document-model";

export const NameInvalid = ph.error("NameInvalid");

export const GoalTooLong = ph.error("GoalTooLong");

export const InvalidCycleRange = ph.error("InvalidCycleRange");

export const CycleOverlap = ph.error("CycleOverlap");

export const CycleNotFound = ph.error("CycleNotFound");

export const CycleDatesLocked = ph.error("CycleDatesLocked");

export const CycleNotActive = ph.error("CycleNotActive");

export const NotNextCycle = ph.error("NotNextCycle");

export const AlreadyInitialized = ph.error("AlreadyInitialized");

export const KeyInvalid = ph.error("KeyInvalid");

export const StatusSetInvalid = ph.error("StatusSetInvalid");

export const DescriptionTooLong = ph.error("DescriptionTooLong");

export const ColorInvalid = ph.error("ColorInvalid");

export const IconInvalid = ph.error("IconInvalid");

export const KeyFixed = ph.error("KeyFixed");

export const AlreadyArchived = ph.error("AlreadyArchived");

export const NotArchived = ph.error("NotArchived");

export const StatusNotFound = ph.error("StatusNotFound");

export const DaysInvalid = ph.error("DaysInvalid");

export const LabelNameTaken = ph.error("LabelNameTaken");

export const LabelInvalid = ph.error("LabelInvalid");

export const GroupNotFound = ph.error("GroupNotFound");

export const LabelNotFound = ph.error("LabelNotFound");

export const GroupNameTaken = ph.error("GroupNameTaken");

export const RepositoryTaken = ph.error("RepositoryTaken");

export const IntakeStatusInvalid = ph.error("IntakeStatusInvalid");

export const RepositoryNotFound = ph.error("RepositoryNotFound");

export const StatusNameInvalid = ph.error("StatusNameInvalid");

export const StatusNameTaken = ph.error("StatusNameTaken");

export const CategoryChangeRefused = ph.error("CategoryChangeRefused");

export const CloseReasonNotAllowed = ph.error("CloseReasonNotAllowed");

export const ReorderIncomplete = ph.error("ReorderIncomplete");

export const LastStatus = ph.error("LastStatus");

export const ReassignCategoryMismatch = ph.error("ReassignCategoryMismatch");
