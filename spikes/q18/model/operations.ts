import type { Action, SourceOf } from "document-model";
import { ph } from "document-model";
import { type SeenSigner, spikeModel } from "./definition.js";

const SEEN_LIMIT = 20;

type SeenEntry = SourceOf<typeof SeenSigner>;

function seenOf(action: Action): SeenEntry {
  const signer = action.context?.signer;
  return {
    actionType: action.type,
    address: signer?.user?.address ?? null,
    networkId: signer?.user?.networkId ?? null,
    chainId: signer?.user?.chainId ?? null,
    appKey: signer?.app?.key ?? null,
    appName: signer?.app?.name ?? null,
  };
}

function record(state: { seen: SeenEntry[] }, action: Action) {
  state.seen.push(seenOf(action));
  if (state.seen.length > SEEN_LIMIT) {
    state.seen.shift();
  }
}

export const spikeOperations = spikeModel.module("spike", {
  operations: ({ global }) => ({
    increment: global({
      input: ph.input({ fields: { by: ph.Int({ required: true }) } }),
      reduce(state, input, { action }) {
        state.counter += input.by;
        record(state, action);
      },
    }),
    addItem: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          label: ph.String({ required: true }),
        },
      }),
      errors: { DuplicateItem: { code: "DUPLICATE_ITEM" } },
      reduce(state, input, { errors, action }) {
        if (state.items.some((item) => item.id === input.id)) {
          throw new errors.DuplicateItem(`Item ${input.id} exists.`);
        }
        state.items.push({ id: input.id, label: input.label });
        record(state, action);
      },
    }),
    renameItem: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          label: ph.String({ required: true }),
        },
      }),
      errors: { ItemNotFound: { code: "ITEM_NOT_FOUND" } },
      reduce(state, input, { errors, action }) {
        const item = state.items.find((entry) => entry.id === input.id);
        if (!item) {
          throw new errors.ItemNotFound(`No item ${input.id}.`);
        }
        item.label = input.label;
        record(state, action);
      },
    }),
    setText: global({
      input: ph.input({
        fields: {
          text: ph.String({ required: true }),
          baseRevision: ph.OID({ required: true }),
          revision: ph.OID({ required: true }),
        },
      }),
      errors: { StaleRevision: { code: "STALE_REVISION" } },
      reduce(state, input, { errors, action }) {
        if (state.textRevision !== input.baseRevision) {
          throw new errors.StaleRevision(
            `Text is at ${state.textRevision}, not ${input.baseRevision}.`,
          );
        }
        state.text = input.text;
        state.textRevision = input.revision;
        record(state, action);
      },
    }),
    setBotAddress: global({
      input: ph.input({ fields: { address: ph.String({ required: true }) } }),
      errors: { BotAlreadySet: { code: "BOT_ALREADY_SET" } },
      reduce(state, input, { errors, action }) {
        if (state.botAddress != null) {
          throw new errors.BotAlreadySet(`Bot is ${state.botAddress}.`);
        }
        state.botAddress = input.address.toLowerCase();
        record(state, action);
      },
    }),
    botStamp: global({
      input: ph.input({ fields: { note: ph.String({ required: true }) } }),
      errors: {
        SignerUnavailable: { code: "SIGNER_UNAVAILABLE" },
        NotBot: { code: "NOT_BOT" },
      },
      reduce(state, input, { errors, action }) {
        const address = action.context?.signer?.user?.address;
        if (!address) {
          throw new errors.SignerUnavailable("The reducer sees no signer.");
        }
        if (address.toLowerCase() !== state.botAddress) {
          throw new errors.NotBot(`${address} is not the bot.`);
        }
        state.botNote = input.note;
        record(state, action);
      },
    }),
  }),
});
