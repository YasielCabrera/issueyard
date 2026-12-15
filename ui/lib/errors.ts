import catalog from "../../packages/agent-client/src/errors.json" with { type: "json" };
import { t } from "../strings/index.js";

const sentences = new Map(
  catalog.errors.map((entry) => [entry.code, entry.sentence.en]),
);

const screamingSnake = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();

/**
 * The catalog code of an error a reducer, a policy or the index subgraph
 * raised: a GraphQL code as is, a reducer error's class name in
 * SCREAMING_SNAKE_CASE (17 "Naming"), or DENIED for a policy refusal.
 */
export function errorCodeOf(error: {
  message?: string;
  code?: string;
  kind?: string;
}): string {
  if (error.kind === "denied") return "DENIED";
  if (error.code && sentences.has(error.code)) return error.code;
  const message = error.message ?? "";
  if (sentences.has(message)) return message;
  for (const word of message.split(/[^A-Za-z_]+/)) {
    const code = screamingSnake(word);
    if (sentences.has(code)) return code;
  }
  return error.code ?? "UNKNOWN";
}

/** The sentence of a code the app knows, or undefined for any other. */
export function knownSentence(code: string): string | undefined {
  if (code === "DENIED") return t("error.denied");
  if (code === "NETWORK") return t("error.network");
  return sentences.get(code);
}

/** The sentence the UI shows for `code` (17 "Error catalog"). */
export const errorSentence = (code: string): string =>
  knownSentence(code) ?? t("error.unknown");

/** An error in full, for "Show details" and bug reports: its code and message. */
export function rawError(error: unknown): string {
  if (typeof error !== "object" || error === null) return String(error);
  const { code, message } = error as { code?: unknown; message?: unknown };
  const text = typeof message === "string" && message ? message : "";
  if (typeof code !== "string") return text || JSON.stringify(error);
  return !text ? code : text.includes(code) ? text : `${code}: ${text}`;
}

/**
 * `reason` when it already reads as a sentence, such as "The folder doesn't
 * exist.". Undefined when it holds a path, a URL, a code or a number, which
 * belong under "Show details".
 */
export function plainSentence(reason: string): string | undefined {
  const text = reason.trim();
  return /^[A-Za-z][A-Za-z ,.'’-]*\.$/.test(text) &&
    !/[A-Z_]{4,}|\.\w/.test(text)
    ? text
    : undefined;
}
