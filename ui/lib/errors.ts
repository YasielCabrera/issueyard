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

/** The sentence the UI shows for `code` (17 "Error catalog"). */
export function errorSentence(code: string): string {
  if (code === "DENIED") return t("error.denied");
  if (code === "NETWORK") return t("error.network");
  return sentences.get(code) ?? t("error.unknown");
}
