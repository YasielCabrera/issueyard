import { ph } from "document-model";
import { at, jsonText } from "../../../shared/types.js";
import { parseJsonObject } from "../../../shared/rules.js";
import { accountModel } from "../definition.js";
import {
  PREFERENCE_VALUE_MAX_BYTES,
  preferenceRule,
} from "../../v1/preferences.js";
import { PreferenceInvalid } from "../errors.js";

type Item = { id: string; at?: string };

/** The parsed value, `null` for a removal, or undefined when malformed. */
function parseValue(text: string | null | undefined): unknown {
  if (text == null) return null;
  if (new TextEncoder().encode(text).length > PREFERENCE_VALUE_MAX_BYTES) {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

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
      errors: [PreferenceInvalid],
      reduce(state, input, { errors }) {
        const rule = preferenceRule(input.key);
        const value = parseValue(input.value);
        const valid =
          rule !== undefined &&
          value !== undefined &&
          rule.scoped === (input.scope != null) &&
          (rule.merge === "item") === (input.itemId != null) &&
          (value === null ||
            (rule.value(value) &&
              (rule.merge === "whole" || (value as Item).id === input.itemId)));
        if (!valid) throw new errors.PreferenceInvalid();

        const preferences = parseJsonObject(state.preferences) ?? {};
        const holder: Record<string, unknown> = rule.scoped
          ? ((preferences[input.key] ??= {}) as Record<string, unknown>)
          : preferences;
        const slot = rule.scoped ? input.scope! : input.key;

        if (rule.merge === "whole") {
          if (value === null) delete holder[slot];
          else holder[slot] = value;
        } else {
          const current = (holder[slot] as Item[] | undefined) ?? [];
          const items = current.filter((item) => item.id !== input.itemId);
          if (value !== null) {
            if (items.length === current.length && items.length >= rule.max!) {
              if (!rule.recent) throw new errors.PreferenceInvalid();
              const oldest = items.reduce((a, b) => (b.at! < a.at! ? b : a));
              items.splice(items.indexOf(oldest), 1);
            }
            items.push(value as Item);
          }
          holder[slot] = items;
        }
        state.preferences = JSON.stringify(preferences);
      },
    }),
  }),
});
