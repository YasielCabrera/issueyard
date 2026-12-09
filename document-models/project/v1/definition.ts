/**
 * Version 1 of the Project document model (03 "Project"). M1 declares the
 * full state, so later milestones add no state field.
 */
import { defineDocumentModel, ph } from "document-model";
import {
  CloseReason,
  StatusCategory,
  SyncMode,
  calendarDate,
} from "../../shared/types.js";

export const ProjectFeatures = ph.object("ProjectFeatures", {
  fields: {
    cycles: ph.Boolean({ required: true }),
    initiatives: ph.Boolean({ required: true }),
    estimates: ph.Boolean({ required: true }),
    subTickets: ph.Boolean({ required: true }),
  },
});

export const Status = ph.object("Status", {
  description:
    "Order within a category is the array order; REORDER_STATUSES moves items.",
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    category: ph.ref(StatusCategory, { required: true }),
    color: ph.String({ required: true }),
    isDefault: ph.Boolean({ required: true }),
    closeReason: ph.ref(CloseReason),
    collapsedByDefault: ph.Boolean({ required: true }),
  },
});

export const DeletedStatus = ph.object("DeletedStatus", {
  fields: {
    id: ph.OID({ required: true }),
    reassignTo: ph.OID({ required: true }),
    deletedAt: ph.DateTime({ required: true }),
  },
});

export const Label = ph.object("Label", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    color: ph.String({ required: true }),
    groupId: ph.OID(),
    description: ph.String(),
  },
});

export const LabelGroup = ph.object("LabelGroup", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    color: ph.String({ required: true }),
  },
});

export const Cycle = ph.object("Cycle", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    goal: ph.String(),
    startDate: calendarDate({ required: true }),
    endDate: calendarDate({ required: true }),
    completedAt: ph.DateTime(),
  },
});

export const Repository = ph.object("Repository", {
  fields: {
    id: ph.OID({ required: true }),
    host: ph.String({ required: true }),
    owner: ph.String({ required: true }),
    name: ph.String({ required: true }),
    githubRepoId: ph.Int({ required: true }),
    connectionId: ph.OID({ required: true }),
    syncMode: ph.ref(SyncMode, { required: true }),
    intakeStatusId: ph.OID({ required: true }),
    importClosedSince: calendarDate(),
    isDefault: ph.Boolean({ required: true }),
    publishNewTickets: ph.Boolean({ required: true }),
  },
});

export const AutoArchive = ph.object("AutoArchive", {
  description: "0 = off; defaults 28 and 7.",
  fields: {
    completedDays: ph.Int({ required: true }),
    canceledDays: ph.Int({ required: true }),
  },
});

export const ProjectAutomation = ph.object("ProjectAutomation", {
  fields: {
    agentStartedStatusId: ph.OID(),
    prOpenedStatusId: ph.OID(),
    prMergedStatusId: ph.OID(),
    autoArchive: ph.ref(AutoArchive, { required: true }),
    completeParentWhenChildrenDone: ph.Boolean({ required: true }),
    closeChildrenWhenParentCloses: ph.Boolean({ required: true }),
  },
});

export const RepositorySyncStatus = ph.object("RepositorySyncStatus", {
  fields: {
    repositoryId: ph.OID({ required: true }),
    lastSyncedAt: ph.DateTime(),
    lastError: ph.String(),
    openGitHubIssueCount: ph.Int(),
  },
});

export const ProjectFeaturesInput = ph.input("ProjectFeaturesInput", {
  fields: {
    cycles: ph.Boolean({ required: true }),
    initiatives: ph.Boolean({ required: true }),
    estimates: ph.Boolean({ required: true }),
    subTickets: ph.Boolean({ required: true }),
  },
});

export const StatusInput = ph.input("StatusInput", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    category: ph.ref(StatusCategory, { required: true }),
    color: ph.String({ required: true }),
    isDefault: ph.Boolean({ required: true }),
    closeReason: ph.ref(CloseReason),
    collapsedByDefault: ph.Boolean({ required: true }),
  },
});

export const AutoArchiveInput = ph.input("AutoArchiveInput", {
  fields: {
    completedDays: ph.Int({ required: true }),
    canceledDays: ph.Int({ required: true }),
  },
});

export const ProjectAutomationInput = ph.input("ProjectAutomationInput", {
  fields: {
    agentStartedStatusId: ph.OID(),
    prOpenedStatusId: ph.OID(),
    prMergedStatusId: ph.OID(),
    autoArchive: ph.ref(AutoArchiveInput, { required: true }),
    completeParentWhenChildrenDone: ph.Boolean({ required: true }),
    closeChildrenWhenParentCloses: ph.Boolean({ required: true }),
  },
});

export const projectModel = defineDocumentModel({
  id: "ticket-landia/project",
  name: "Project",
  description:
    "One per project: key, details, features, statuses, labels, cycles, repositories, automation and the number floor.",
  extension: ".project",
  version: 1,
  author: {
    name: "ticket-landia",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("ProjectState", {
        fields: {
          workspaceId: ph.PHID({ required: true }),
          key: ph.String({ required: true }),
          rosterId: ph.PHID(),
          name: ph.String({ required: true }),
          description: ph.String(),
          icon: ph.String(),
          color: ph.String(),
          leadAddress: ph.EthereumAddress(),
          archivedAt: ph.DateTime(),
          restricted: ph.Boolean({ required: true }),
          features: ph.ref(ProjectFeatures, { required: true }),
          statuses: ph.list(ph.ref(Status, { required: true }), {
            required: true,
          }),
          deletedStatuses: ph.list(ph.ref(DeletedStatus, { required: true }), {
            required: true,
          }),
          labels: ph.list(ph.ref(Label, { required: true }), {
            required: true,
          }),
          labelGroups: ph.list(ph.ref(LabelGroup, { required: true }), {
            required: true,
          }),
          cycles: ph.list(ph.ref(Cycle, { required: true }), {
            required: true,
          }),
          repositories: ph.list(ph.ref(Repository, { required: true }), {
            required: true,
          }),
          automation: ph.ref(ProjectAutomation, { required: true }),
          numberFloor: ph.Int({ required: true }),
          syncStatus: ph.list(
            ph.ref(RepositorySyncStatus, { required: true }),
            {
              required: true,
            },
          ),
        },
      }),
      initialValue: {
        workspaceId: "",
        key: "",
        rosterId: null,
        name: "",
        description: null,
        icon: null,
        color: null,
        leadAddress: null,
        archivedAt: null,
        restricted: false,
        features: {
          cycles: false,
          initiatives: false,
          estimates: false,
          subTickets: false,
        },
        statuses: [],
        deletedStatuses: [],
        labels: [],
        labelGroups: [],
        cycles: [],
        repositories: [],
        automation: {
          agentStartedStatusId: null,
          prOpenedStatusId: null,
          prMergedStatusId: null,
          autoArchive: { completedDays: 0, canceledDays: 0 },
          completeParentWhenChildrenDone: false,
          closeChildrenWhenParentCloses: false,
        },
        numberFloor: 0,
        syncStatus: [],
      },
    },
  },
});
