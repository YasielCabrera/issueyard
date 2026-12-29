import catalog from "../../packages/agent-client/src/errors.json" with { type: "json" };
import { isDriveText } from "../strings/drive.js";
import { formatDateTime, t } from "../strings/index.js";
import { IndexApiError } from "./index-api.js";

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
  if (sentences.has(message) || isDriveText(message)) return message;
  for (const word of message.split(/[^A-Za-z_]+/)) {
    const code = screamingSnake(word);
    if (sentences.has(code)) return code;
  }
  return error.code ?? "UNKNOWN";
}

/** The sentence of a code the app knows, or undefined for any other. */
export function knownSentence(code: string): string | undefined {
  // A browser's own refusal, such as an expired sign-in, is already a sentence.
  if (isDriveText(code)) return code;
  if (code === "DENIED") return t("error.denied");
  if (code === "NETWORK") return t("error.network");
  return sentences.get(code);
}

/** The sentence the UI shows for `code` (17 "Error catalog"). */
export const errorSentence = (code: string): string =>
  knownSentence(code) ?? t("error.unknown");

/** An error in full, for bug reports only: its code and message. */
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
 * must not be shown.
 */
export function plainSentence(reason: string): string | undefined {
  const text = reason.trim();
  return /^[A-Za-z][A-Za-z ,.'’-]*\.$/.test(text) &&
    !/[A-Z_]{4,}|\.\w/.test(text)
    ? text
    : undefined;
}

/**
 * Why something failed, in a sentence people can read: the catalog's, or the
 * error's own when it is one. Undefined for any other error, whose text must
 * not be shown (12 §4.8). A shell command rejects with a string.
 */
export function reasonOf(error: unknown): string | undefined {
  const known =
    typeof error === "object" && error !== null
      ? knownSentence(errorCodeOf(error))
      : undefined;
  return (
    known ??
    (error instanceof IndexApiError
      ? undefined
      : plainSentence(rawError(error)))
  );
}

/** `reasonOf` for `Failure`, or `fallback` with the raw error to copy. */
export function explained(error: unknown, fallback: string) {
  const sentence = reasonOf(error);
  if (sentence) return { text: sentence };
  return {
    text: fallback,
    details: [
      [t("failure.error"), rawError(error)],
      [t("failure.time"), formatDateTime(new Date())],
    ] as const,
  };
}
