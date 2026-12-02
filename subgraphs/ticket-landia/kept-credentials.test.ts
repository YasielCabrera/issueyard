// The desktop's kept credentials below the Switchboard: what the read model
// answers while Renown answers and while it doesn't, with real credentials
// from the Renown double. The read model in the running desktop stack is in
// tests/e2e/desktop/offline-start.e2e.ts.
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  RenownDouble,
  TEST_CHAIN_ID,
  type TestIdentity,
} from "../../tests/harness/renown/index.ts";
import {
  CredentialKeep,
  type CredentialsInput,
  isKeepable,
  keepVerified,
  lookupCredentials,
  renownUpstream,
  rowOf,
} from "./kept-credentials.ts";

let double: RenownDouble;
let owner: TestIdentity;
let root: string;
let keep: CredentialKeep;

const now = () => new Date();
const inputFor = (identity: TestIdentity): CredentialsInput => ({
  driveId: `renown-${identity.address}`,
  ethAddress: identity.address,
  did: identity.appKey,
  includeRevoked: true,
});
const lookup = (identity: TestIdentity) =>
  lookupCredentials(inputFor(identity), {
    upstream: renownUpstream(double.url),
    keep,
    now,
  });

beforeAll(async () => {
  double = await RenownDouble.start();
  double.account("owner");
});

afterAll(() => double.stop());

beforeEach(async () => {
  await double.goOnline();
  owner = await double.identity("owner");
  mkdirSync(path.join(process.cwd(), ".ph"), { recursive: true });
  root = mkdtempSync(path.join(process.cwd(), ".ph", "kept-credentials-"));
  keep = new CredentialKeep(path.join(root, "kept-credentials.json"));
  return () => {
    rmSync(root, { recursive: true, force: true });
  };
});

describe("while Renown answers", () => {
  it("returns Renown's credential and keeps it, owner-only", async () => {
    const { rows, from } = await lookup(owner);
    expect(from).toBe("renown");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.credentialSubjectId).toBe(owner.appKey);
    expect(keep.get(owner.address, owner.appKey)).toEqual(rows);
    expect(
      statSync(path.join(root, "kept-credentials.json")).mode & 0o777,
    ).toBe(0o600);
  });

  it("drops what it kept when Renown says the key has no credential", async () => {
    await lookup(owner);
    double.revoke(owner.address, owner.appKey);
    expect((await lookup(owner)).rows).toEqual([]);
    expect(keep.get(owner.address, owner.appKey)).toEqual([]);
    await double.goOffline();
    await expect(lookup(owner)).resolves.toEqual({ rows: [], from: "kept" });
  });
});

describe("while Renown is unreachable", () => {
  it("answers with the credential it kept for that address and key", async () => {
    const online = await lookup(owner);
    await double.goOffline();
    await expect(lookup(owner)).resolves.toEqual({
      rows: online.rows,
      from: "kept",
    });
  });

  it("answers nothing for a key it never verified, even of the same address", async () => {
    await lookup(owner);
    const otherKey = await double.identity("owner");
    await double.goOffline();
    await expect(lookup(otherKey)).resolves.toEqual({ rows: [], from: "kept" });
  });

  it("returns a kept credential past its expiry", async () => {
    const shortLived = await double.identity("owner", "user", {
      issue: false,
    });
    const served = await RenownDouble.start({ expired: "serve" });
    try {
      await served.issue(shortLived.wallet, shortLived.appKey, "t", {
        lifetimeDays: -1,
      });
      const online = await lookupCredentials(inputFor(shortLived), {
        upstream: renownUpstream(served.url),
        keep,
        now,
      });
      expect(online.rows).toHaveLength(1);
      await served.goOffline();
      const offline = await lookupCredentials(inputFor(shortLived), {
        upstream: renownUpstream(served.url),
        keep,
        now,
      });
      expect(offline).toEqual({ rows: online.rows, from: "kept" });
    } finally {
      await served.stop();
    }
  });
});

describe("what it keeps", () => {
  it("keeps only a credential whose proof the address signed for that key", async () => {
    const credential = await double.issue(owner.wallet, owner.appKey);
    const row = rowOf(credential, TEST_CHAIN_ID);
    await expect(isKeepable(row, owner.address, owner.appKey)).resolves.toBe(
      true,
    );
    await expect(
      isKeepable(row, owner.address, "did:key:zOther"),
    ).resolves.toBe(false);
    await expect(
      isKeepable({ ...row, revoked: true }, owner.address, owner.appKey),
    ).resolves.toBe(false);
    const forged = { ...row, credentialSubjectApp: "forged" };
    await expect(isKeepable(forged, owner.address, owner.appKey)).resolves.toBe(
      false,
    );
    const stranger = await double.identity("stranger");
    await expect(isKeepable(row, stranger.address, owner.appKey)).resolves.toBe(
      false,
    );
  });

  it("keeps a delegation the Switchboard verified itself, which then answers offline", async () => {
    const credential = await double.issue(owner.wallet, owner.appKey);
    await expect(
      keepVerified(keep, credential, TEST_CHAIN_ID, now()),
    ).resolves.toBe(true);
    await double.goOffline();
    await expect(lookup(owner)).resolves.toEqual({
      rows: [rowOf(credential, TEST_CHAIN_ID)],
      from: "kept",
    });
  });

  it("does not keep a delegation it verified when the proof fails", async () => {
    const credential = await double.issue(owner.wallet, owner.appKey);
    const forged = {
      ...credential,
      credentialSubject: { ...credential.credentialSubject, app: "forged" },
    };
    await expect(
      keepVerified(keep, forged, TEST_CHAIN_ID, now()),
    ).resolves.toBe(false);
    expect(keep.get(owner.address, owner.appKey)).toEqual([]);
  });

  it("returns no revoked credential, even when asked for revoked ones", async () => {
    const credential = await double.issue(owner.wallet, owner.appKey);
    const revoked = { ...rowOf(credential, TEST_CHAIN_ID), revoked: true };
    const result = await lookupCredentials(inputFor(owner), {
      upstream: () => Promise.resolve({ kind: "answer", rows: [revoked] }),
      keep,
      now,
    });
    expect(result.rows).toEqual([]);
    expect(keep.get(owner.address, owner.appKey)).toEqual([]);
  });

  it("keeps nothing Renown returns that fails the check", async () => {
    const credential = await double.issue(owner.wallet, owner.appKey);
    const forged = {
      ...rowOf(credential, TEST_CHAIN_ID),
      credentialSubjectApp: "forged",
    };
    const result = await lookupCredentials(inputFor(owner), {
      upstream: () => Promise.resolve({ kind: "answer", rows: [forged] }),
      keep,
      now,
    });
    expect(result.rows).toEqual([forged]);
    expect(keep.get(owner.address, owner.appKey)).toEqual([]);
  });
});
