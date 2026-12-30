import { defineDocumentModel, ph } from "document-model";

const SpikeItem = ph.object("SpikeItem", {
  fields: {
    id: ph.OID({ required: true }),
    label: ph.String({ required: true }),
  },
});

export const spikeModel = defineDocumentModel({
  id: "issueyard/spike",
  name: "Spike",
  description:
    "Throwaway model for the M0 spikes. Never ships: only tests import it.",
  extension: ".spike",
  version: 1,
  author: { name: "issueyard", website: null },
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
        },
      }),
      initialValue: {
        counter: 0,
        items: [],
        text: "",
        textRevision: "r0",
        botAddress: null,
        botNote: null,
      },
    },
  },
});
