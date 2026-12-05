import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { actorOf, sameAddress, signerOf } from "../../../shared/rules.js";
import { initiativeModel } from "../definition.js";

const BODY_MAX = 10_000;

const UpdateNotFound = { code: "UPDATE_NOT_FOUND" };
const UpdateEmpty = { code: "UPDATE_EMPTY" };
const UpdateTooLong = { code: "UPDATE_TOO_LONG" };
const NotAuthor = { code: "NOT_AUTHOR" };

const updateFields = () => ({
  id: ph.OID({ required: true }),
  body: ph.String({ required: true }),
  at: at(),
});

export const initiativeUpdates = initiativeModel.module("updates", {
  operations: ({ global }) => ({
    addInitiativeUpdate: global({
      input: ph.input({ fields: updateFields() }),
      errors: { UpdateEmpty, UpdateTooLong },
      reduce(state, input, { errors, action }) {
        const body = input.body.trim();
        if (body.length === 0) throw new errors.UpdateEmpty();
        if (body.length > BODY_MAX) throw new errors.UpdateTooLong();
        if (state.updates.some((update) => update.id === input.id)) return;
        state.updates.push({
          id: input.id,
          body,
          author: actorOf(action),
          createdAt: input.at,
          editedAt: null,
        });
      },
    }),

    editInitiativeUpdate: global({
      input: ph.input({ fields: updateFields() }),
      errors: { UpdateNotFound, NotAuthor, UpdateEmpty, UpdateTooLong },
      reduce(state, input, { errors, action }) {
        const update = state.updates.find((item) => item.id === input.id);
        if (!update) throw new errors.UpdateNotFound();
        if (!sameAddress(signerOf(action).address, update.author.address)) {
          throw new errors.NotAuthor();
        }
        const body = input.body.trim();
        if (body.length === 0) throw new errors.UpdateEmpty();
        if (body.length > BODY_MAX) throw new errors.UpdateTooLong();
        update.body = body;
        update.editedAt = input.at;
      },
    }),

    deleteInitiativeUpdate: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { UpdateNotFound, NotAuthor },
      reduce(state, input, { errors, action }) {
        const update = state.updates.find((item) => item.id === input.id);
        if (!update) throw new errors.UpdateNotFound();
        if (!sameAddress(signerOf(action).address, update.author.address)) {
          throw new errors.NotAuthor();
        }
        state.updates = state.updates.filter((item) => item.id !== input.id);
      },
    }),
  }),
});
