/**
 * A Switchboard for a seeded run (16 "Seed datasets"): the product's package
 * with the seed's timeline as the id source and clock of the index mutations
 * and as the stamp of every processor dispatch, and a Switchboard key drawn
 * from the seed. Two runs of one seed, on one machine or two, store the same
 * document ids and operations. The signatures differ: ECDSA signs with a
 * random nonce (see README.md).
 */
import { createECDH, createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, freshDataDir } from "../switchboard/index.js";
import { startTracker, type Tracker } from "../tracker/index.js";
import { installTimeline, SeedTimeline } from "./timeline.js";

export {
  SeedTimeline,
  installTimeline,
  installedTimeline,
} from "./timeline.js";

/** The order of P-256: a private key is below it. */
const P256_ORDER = BigInt(
  "0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551",
);

const base64url = (bytes: Buffer) => bytes.toString("base64url");

/** A Renown keypair file whose P-256 key derives from the seed. */
export function seededKeypair(seed: number, dir: string): string {
  let material = createHash("sha256")
    .update(`ticket-landia-seed-key:${seed}`)
    .digest();
  while (
    BigInt(`0x${material.toString("hex")}`) >= P256_ORDER ||
    material.every((byte) => byte === 0)
  )
    material = createHash("sha256").update(material).digest();
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(material);
  const point = ecdh.getPublicKey();
  const publicKey = {
    kty: "EC",
    crv: "P-256",
    x: base64url(point.subarray(1, 33)),
    y: base64url(point.subarray(33, 65)),
    ext: true,
    key_ops: ["verify"],
  };
  const privateKey = {
    ...publicKey,
    d: base64url(material),
    key_ops: ["sign"],
  };
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "seed-keypair.json");
  writeFileSync(path, JSON.stringify({ keyPair: { publicKey, privateKey } }));
  return path;
}

export type SeededTracker = Tracker & { timeline: SeedTimeline };

/** Starts a tracker whose writes come from `seed`'s timeline. One per process at a time. */
export async function startSeededTracker(
  seed: number,
  options: { dataDir?: string; keepData?: boolean } = {},
): Promise<SeededTracker> {
  const timeline = new SeedTimeline(seed);
  installTimeline(timeline);
  const keyDir = freshDataDir(`seed-key-${seed}`);
  try {
    const tracker = await startTracker({
      ...options,
      package: {
        subgraphs: `${REPO_ROOT}/tests/harness/seed/subgraphs.ts`,
        processors: `${REPO_ROOT}/tests/harness/seed/processors.ts`,
      },
      keypairPath: seededKeypair(seed, keyDir),
    });
    return {
      ...tracker,
      timeline,
      async stop() {
        await tracker.stop();
        installTimeline(undefined);
        rmSync(keyDir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    installTimeline(undefined);
    rmSync(keyDir, { recursive: true, force: true });
    throw error;
  }
}
