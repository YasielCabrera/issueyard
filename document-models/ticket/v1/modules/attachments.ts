import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { ticketModel } from "../definition.js";

const MiB = 1024 * 1024;
const ATTACHMENT_MAX = 100;

/** 05 "Attachments": images 10 MiB each, other files 50 MiB each. */
const sizeLimit = (mimeType: string) =>
  mimeType.toLowerCase().startsWith("image/") ? 10 * MiB : 50 * MiB;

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
      reduce(state, input, { errors }) {
        if (state.attachments.some((a) => a.ref === input.ref)) return;
        if (input.sizeBytes <= 0) throw new errors.AttachmentEmpty();
        if (input.sizeBytes > sizeLimit(input.mimeType)) {
          throw new errors.AttachmentTooLarge();
        }
        if (state.attachments.length >= ATTACHMENT_MAX) {
          throw new errors.AttachmentLimit();
        }
        state.attachments.push({
          id: input.id,
          ref: input.ref,
          name: input.name,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          createdAt: input.at,
        });
      },
    }),

    removeAttachment: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      reduce(state, input) {
        state.attachments = state.attachments.filter((a) => a.id !== input.id);
      },
    }),
  }),
});
