import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { tokenKey } from "./config.js";
import { GitHubError } from "./errors.js";

/**
 * AES-256-GCM with `TICKET_LANDIA_TOKEN_KEY` (14 §6). The stored text is
 * `v1.` plus base64(iv | tag | ciphertext). A token never sits in a column
 * in the clear.
 */
export function encryptToken(
  plain: string,
  key: Buffer = requireKey(),
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v1.${Buffer.concat([iv, tag, ciphertext]).toString("base64")}`;
}

export function decryptToken(
  stored: string,
  key: Buffer = requireKey(),
): string {
  if (!stored.startsWith("v1."))
    throw new GitHubError(
      "INVALID_INPUT",
      "The stored GitHub token is unreadable.",
    );
  const raw = Buffer.from(stored.slice(3), "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}

function requireKey(): Buffer {
  const key = tokenKey();
  if (!key)
    throw new GitHubError(
      "INVALID_INPUT",
      "The token store has no key, so a GitHub token can't be saved.",
    );
  return key;
}
