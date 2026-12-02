import { ph } from "document-model";
import {
  LinkKind,
  LinkSource,
  at,
  notImplemented,
} from "../../../shared/types.js";
import { ticketModel } from "../definition.js";

export const ticketLinks = ticketModel.module("links", {
  operations: ({ global }) => ({
    addLink: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          kind: ph.ref(LinkKind, { required: true }),
          key: ph.String({ required: true }),
          url: ph.URL(),
          title: ph.String(),
          state: ph.String(),
          source: ph.ref(LinkSource, { required: true }),
          closing: ph.Boolean(),
          at: at(),
        },
      }),
      errors: {
        LinkTombstoned: { code: "LINK_TOMBSTONED" },
        InvalidInput: { code: "INVALID_INPUT" },
      },
      reduce: notImplemented,
    }),

    updateLinkSnapshot: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          url: ph.URL(),
          title: ph.String(),
          state: ph.String(),
          closing: ph.Boolean(),
          mergedIntoDefaultBranch: ph.Boolean({
            description: "Transient: read by PR automation, not stored.",
          }),
          at: at(),
        },
      }),
      reduce: notImplemented,
    }),

    removeLink: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      reduce: notImplemented,
    }),
  }),
});
