import { defineDocumentModel, ph } from "document-model";

export const SpikeItem = ph.object("SpikeItem", {
  fields: {
    id: ph.OID({ required: true }),
    label: ph.String({ required: true }),
  },
});

/** What a reducer saw of the signer of one operation. */
export const SeenSigner = ph.object("SeenSigner", {
  fields: {
    actionType: ph.String({ required: true }),
    address: ph.String(),
    networkId: ph.String(),
    chainId: ph.Int(),
    appKey: ph.String(),
    appName: ph.String(),
  },
});

export const spikeModel = defineDocumentModel({
  id: "ticket-landia/spike",
  name: "Spike",
  description:
    "Throwaway model for the M0 spikes. Never ships: only spikes/ and tests import it.",
  extension: ".spike",
  version: 1,
  author: { name: "ticket-landia", website: null },
  scopes: {
    global: {
      schema: ph.object("SpikeState", {
        fields: {
          counter: ph.Int({ required: true }),
          items: ph.list(ph.ref(SpikeItem, { required: true }), {
            required: true,
          }),
          text: ph.String({ required: true }),
          textRevision: ph.OID({ required: true }),
          botAddress: ph.String(),
          botNote: ph.String(),
          seen: ph.list(ph.ref(SeenSigner, { required: true }), {
            required: true,
          }),
        },
      }),
      initialValue: {
        counter: 0,
        items: [],
        text: "",
        textRevision: "r0",
        botAddress: null,
        botNote: null,
        seen: [],
      },
    },
  },
});
