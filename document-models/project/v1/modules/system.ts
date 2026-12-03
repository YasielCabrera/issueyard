import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { projectModel } from "../definition.js";

export const projectSystem = projectModel.module("system", {
  operations: ({ global }) => ({
    raiseNumberFloor: global({
      input: ph.input({
        fields: { number: ph.Int({ required: true }), at: at() },
      }),
      reduce(state, input) {
        state.numberFloor = Math.max(state.numberFloor, input.number);
      },
    }),
  }),
});
