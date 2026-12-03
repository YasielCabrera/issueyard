import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { normalizeAddress } from "../../../shared/rules.js";
import { ticketModel } from "../definition.js";

/** Records an explicit choice; `subscribed: false` is an unsubscribe (11). */
function choose(
  state: { watchers: { address: string; subscribed: boolean }[] },
  input: { address: string },
  subscribed: boolean,
) {
  const address = normalizeAddress(input.address);
  const watcher = state.watchers.find((w) => w.address === address);
  if (watcher) watcher.subscribed = subscribed;
  else state.watchers.push({ address, subscribed });
}

const addressInput = () =>
  ph.input({
    fields: { address: ph.EthereumAddress({ required: true }), at: at() },
  });

export const ticketWatchers = ticketModel.module("watchers", {
  operations: ({ global }) => ({
    watch: global({
      input: addressInput(),
      reduce: (state, input) => choose(state, input, true),
    }),
    unwatch: global({
      input: addressInput(),
      reduce: (state, input) => choose(state, input, false),
    }),
  }),
});
