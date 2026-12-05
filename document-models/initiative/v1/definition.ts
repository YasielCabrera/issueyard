/**
 * Version 1 of the Initiative document model (03 "Initiative", 09
 * "Initiatives"). Health is computed in the index and never stored.
 */
import { defineDocumentModel, ph } from "document-model";
import {
  Actor,
  EPOCH,
  InitiativeStatus,
  Priority,
  calendarDate,
} from "../../shared/types.js";

export const InitiativeUpdate = ph.object("InitiativeUpdate", {
  fields: {
    id: ph.OID({ required: true }),
    body: ph.String({ required: true }),
    author: ph.ref(Actor, { required: true }),
    createdAt: ph.DateTime({ required: true }),
    editedAt: ph.DateTime(),
  },
});

const noActor = {
  address: null,
  appKey: null,
  label: null,
  githubLogin: null,
};

export const initiativeModel = defineDocumentModel({
  id: "ticket-landia/initiative",
  name: "Initiative",
  description:
    "A workspace-level goal with a time frame that groups tickets across projects, with status updates.",
  extension: ".initiative",
  version: 1,
  author: {
    name: "ticket-landia",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("InitiativeState", {
        fields: {
          title: ph.String({ required: true }),
          description: ph.String({ required: true }),
          descriptionRevision: ph.Int({ required: true }),
          descriptionRevisionId: ph.OID({ required: true }),
          status: ph.ref(InitiativeStatus, { required: true }),
          ownerAddress: ph.EthereumAddress(),
          priority: ph.ref(Priority, { required: true }),
          startDate: calendarDate(),
          targetDate: calendarDate(),
          projectIds: ph.list(ph.PHID({ required: true }), { required: true }),
          updates: ph.list(ph.ref(InitiativeUpdate, { required: true }), {
            required: true,
          }),
          createdAt: ph.DateTime({ required: true }),
          createdBy: ph.ref(Actor, { required: true }),
        },
      }),
      initialValue: {
        title: "",
        description: "",
        descriptionRevision: 0,
        descriptionRevisionId: "",
        status: "PLANNED",
        ownerAddress: null,
        priority: "NONE",
        startDate: null,
        targetDate: null,
        projectIds: [],
        updates: [],
        createdAt: EPOCH,
        createdBy: noActor,
      },
    },
  },
});
