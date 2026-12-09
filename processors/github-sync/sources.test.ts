import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encryptToken } from "./crypto.js";
import { TokenSources } from "./sources.js";
import type { StoredSecret } from "./store.js";

/** A token store whose one secret was encrypted with another key. */
function storeWith(row: StoredSecret) {
  const rows = new Map([[row.secret_ref, row]]);
  return {
    rows,
    getSecret: (ref: string) => Promise.resolve(rows.get(ref)),
    deleteSecret: (ref: string) => {
      rows.delete(ref);
      return Promise.resolve();
    },
  };
}

const secret = (kind: string, oldKey: Buffer): StoredSecret => ({
  secret_ref: `secret-${kind}`,
  owner_address: "0xaa",
  host: "github.com",
  kind,
  account_login: "octo",
  github_user_id: 1,
  access_token: encryptToken("gho_access", oldKey),
  access_token_expires_at: new Date(Date.now() + 3_600_000),
  refresh_token: encryptToken("ghr_refresh", oldKey),
  refresh_token_expires_at: null,
});

let saved: string | undefined;
beforeEach(() => {
  saved = process.env.ISSUEYARD_TOKEN_KEY;
  // The new key a restored desktop makes at its first start.
  process.env.ISSUEYARD_TOKEN_KEY = randomBytes(32).toString("base64");
});
afterEach(() => {
  if (saved === undefined) delete process.env.ISSUEYARD_TOKEN_KEY;
  else process.env.ISSUEYARD_TOKEN_KEY = saved;
});

describe("a token the store's key can't read", () => {
  // AC 15-22
  it.each(["APP_USER", "PERSONAL_TOKEN"])(
    "counts as lost for %s, so its connection reads Reconnect needed",
    async (kind) => {
      const row = secret(kind, randomBytes(32));
      const store = storeWith(row);
      const sources = new TokenSources(store as never);
      const source = await sources.source(row.secret_ref);
      await expect(source.token()).rejects.toMatchObject({
        code: "RECONNECT_NEEDED",
      });
      expect(store.rows.has(row.secret_ref)).toBe(false);
    },
  );
});
