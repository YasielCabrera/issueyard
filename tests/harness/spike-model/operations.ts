import { ph } from "document-model";
import { spikeModel } from "./definition.js";

const DuplicateItem = ph.error("DuplicateItem");
const StaleRevision = ph.error("StaleRevision");
const BotAlreadySet = ph.error("BotAlreadySet");
const SignerUnavailable = ph.error("SignerUnavailable");
const NotBot = ph.error("NotBot");

export const spikeOperations = spikeModel.module("spike", {
  operations: ({ global }) => ({
    increment: global({
      input: ph.input({ fields: { by: ph.Int({ required: true }) } }),
      reduce(state, input) {
        state.counter += input.by;
      },
    }),
    addItem: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          label: ph.String({ required: true }),
        },
      }),
      errors: [DuplicateItem],
      reduce(state, input, { errors }) {
        if (state.items.some((item) => item.id === input.id)) {
          throw new errors.DuplicateItem(`Item ${input.id} exists.`);
        }
        state.items.push({ id: input.id, label: input.label });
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
      errors: [StaleRevision],
      reduce(state, input, { errors }) {
        if (state.textRevision !== input.baseRevision) {
          throw new errors.StaleRevision(
            `Text is at ${state.textRevision}, not ${input.baseRevision}.`,
          );
        }
        state.text = input.text;
        state.textRevision = input.revision;
      },
    }),
    setBotAddress: global({
      input: ph.input({ fields: { address: ph.String({ required: true }) } }),
      errors: [BotAlreadySet],
      reduce(state, input, { errors }) {
        if (state.botAddress != null) {
          throw new errors.BotAlreadySet(`Bot is ${state.botAddress}.`);
        }
        state.botAddress = input.address.toLowerCase();
      },
    }),
    botStamp: global({
      input: ph.input({ fields: { note: ph.String({ required: true }) } }),
      errors: [SignerUnavailable, NotBot],
      reduce(state, input, { errors, action }) {
        const address = action.context?.signer?.user?.address;
        if (!address) {
          throw new errors.SignerUnavailable("The reducer sees no signer.");
        }
        if (address.toLowerCase() !== state.botAddress) {
          throw new errors.NotBot(`${address} is not the bot.`);
        }
        state.botNote = input.note;
      },
    }),
  }),
});
