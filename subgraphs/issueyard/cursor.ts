/** Keyset cursors: base64url JSON of `h`, a hash of the arguments, and the last row's fields. */
import { createHash } from "node:crypto";
import { invalid } from "./errors.js";

export const argsHash = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(value))
    .digest("base64url")
    .slice(0, 16);

export const encodeCursor = (hash: string, fields: Record<string, unknown>) =>
  Buffer.from(JSON.stringify({ h: hash, ...fields })).toString("base64url");

/** The cursor's fields, or INVALID_INPUT for one that isn't ours. */
export function decodeCursor(
  after: string,
  hash: string,
): Record<string, unknown> {
  let cursor: Record<string, unknown> | null;
  try {
    cursor = JSON.parse(
      Buffer.from(after, "base64url").toString(),
    ) as typeof cursor;
  } catch {
    return invalid("after", "The cursor isn't valid.");
  }
  if (!cursor || cursor.h !== hash)
    return invalid("after", "The cursor comes from other arguments.");
  return cursor;
}
