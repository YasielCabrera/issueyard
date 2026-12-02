import { ph } from "document-model";
import { at, notImplemented } from "../../../shared/types.js";
import { ticketModel } from "../definition.js";

export const ticketAttachments = ticketModel.module("attachments", {
  operations: ({ global }) => ({
    addAttachment: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          ref: ph.AttachmentRef({ required: true }),
          name: ph.String({ required: true }),
          mimeType: ph.String({ required: true }),
          sizeBytes: ph.Int({ required: true }),
          at: at(),
        },
      }),
      errors: {
        AttachmentLimit: { code: "ATTACHMENT_LIMIT" },
        AttachmentTooLarge: { code: "ATTACHMENT_TOO_LARGE" },
        AttachmentEmpty: { code: "ATTACHMENT_EMPTY" },
      },
      reduce: notImplemented,
    }),

    removeAttachment: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      reduce: notImplemented,
    }),
  }),
});
