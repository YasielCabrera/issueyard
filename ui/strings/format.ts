import { IntlMessageFormat } from "intl-messageformat";

type Values = Record<string, string | number | Date>;

/** Each host imports only the messages it displays. */
export function createTranslator<Key extends string>(
  messages: Record<Key, string>,
) {
  const formats = new Map<Key, IntlMessageFormat>();
  return function t(key: Key, values?: Values): string {
    let format = formats.get(key);
    if (!format) {
      format = new IntlMessageFormat(messages[key], "en");
      formats.set(key, format);
    }
    return String(format.format(values));
  };
}
