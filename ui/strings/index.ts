import { IntlMessageFormat } from "intl-messageformat";
import { en } from "./en.js";
import { palette } from "./palette.js";
import { views } from "./views.js";
import { viewsActions } from "./views-actions.js";

const messages = { ...en, ...views, ...viewsActions, ...palette };
export type MessageKey = keyof typeof messages;
export { formatDate, formatRange, formatRelative } from "./dates.js";

type Values = Record<string, string | number | Date>;

const formats = new Map<MessageKey, IntlMessageFormat>();

/** The English text of `key`, with `values` filled in (ICU message syntax). */
export function t(key: MessageKey, values?: Values): string {
  let format = formats.get(key);
  if (!format) {
    format = new IntlMessageFormat(messages[key], "en");
    formats.set(key, format);
  }
  return String(format.format(values));
}
