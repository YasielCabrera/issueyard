import { ph } from "document-model";
import { at, jsonText, notImplemented } from "../../../shared/types.js";
import { accountModel } from "../definition.js";

export const accountPreferences = accountModel.module("preferences", {
  operations: ({ global }) => ({
    setPreference: global({
      input: ph.input({
        fields: {
          key: ph.String({ required: true }),
          scope: ph.PHID({
            description: "The workspace or project id a nested key is under.",
          }),
          itemId: ph.PHID({
            description: "The item of a per-item list; null value removes it.",
          }),
          value: jsonText(),
          at: at(),
        },
      }),
      errors: { PreferenceInvalid: { code: "PREFERENCE_INVALID" } },
      reduce: notImplemented,
    }),
  }),
});
