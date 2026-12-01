import { IntlMessageFormat } from "intl-messageformat";
import type { MessageKey } from "./en.js";
import { en } from "./en.js";

export type { MessageKey } from "./en.js";
export { formatDate, formatRange, formatRelative } from "./dates.js";

type Values = Record<string, string | number | Date>;

const formats = new Map<MessageKey, IntlMessageFormat>();

/** The English text of `key`, with `values` filled in (ICU message syntax). */
export function t(key: MessageKey, values?: Values): string {
  let format = formats.get(key);
  if (!format) {
    format = new IntlMessageFormat(en[key], "en");
    formats.set(key, format);
  }
  return String(format.format(values));
}
