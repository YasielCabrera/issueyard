import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { displayNameOf } from "../../../shared/display-name.js";
import { accountModel } from "../definition.js";

export const accountProfile = accountModel.module("profile", {
  operations: ({ global }) => ({
    setDisplayName: global({
      input: ph.input({
        fields: {
          displayName: ph.String({ required: true }),
          at: at(),
        },
      }),
      errors: { DisplayNameInvalid: { code: "DISPLAY_NAME_INVALID" } },
      reduce(state, input, { errors }) {
        const displayName = displayNameOf(input.displayName);
        if (displayName === null) throw new errors.DisplayNameInvalid();
        state.displayName = displayName;
      },
    }),
  }),
});
