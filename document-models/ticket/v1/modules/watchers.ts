import { ph } from "document-model";
import { at, notImplemented } from "../../../shared/types.js";
import { ticketModel } from "../definition.js";

const addressInput = () =>
  ph.input({
    fields: { address: ph.EthereumAddress({ required: true }), at: at() },
  });

export const ticketWatchers = ticketModel.module("watchers", {
  operations: ({ global }) => ({
    watch: global({ input: addressInput(), reduce: notImplemented }),
    unwatch: global({ input: addressInput(), reduce: notImplemented }),
  }),
});
