// Q37: is an operation made offline accepted when it syncs after its
// signer's credential expired? Run with `pnpm spike:q37`.
//
// The two-reactor harness (an in-process Switchboard and a client peer built
// as Connect builds its reactor) and the Renown double, which issues 7-day
// credentials. Powerhouse and the Renown SDK read Date.now() directly, so the
// clock seam drives a shim that shifts the whole process's Date by the
// TestClock's offset; timers keep real time.
//
// For each signer (the user's Connect key, a device key delegated to the same
// address, the Switchboard's bot key), each double answer for an expired
// credential (hide: 404 like the SDK's own Switchboard source; serve: return
// it) and each Switchboard auth setting (off; on with offlineCredentials):
//   day 0  online: the bot creates a drive and a document, the peer pulls it
//   day 1  offline: the signer writes A (before expiry)
//   day 8  offline: the signer writes B (after expiry)
//   day 8  online: sync; is A and B on the receiving side, refused, or stuck?
//
// Prints a table and writes spikes/q37/last-run.json.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TestClock } from "../../tests/harness/clock/index.ts";
import {
  RenownDouble,
  testWallet,
  type IdentityKind,
} from "../../tests/harness/renown/index.ts";
import { REPO_ROOT } from "../../tests/harness/switchboard/index.ts";
import { startTwoReactors } from "../../tests/harness/two-reactors/index.ts";
import { Spike } from "../q18/model/index.ts";

const DAY = 24 * 60 * 60 * 1000;
const RealDate = Date;
// Each scenario starts a fresh TestClock at real time.
let clock = new TestClock(RealDate.now());
let started = clock.nowMs();
const offset = () => clock.nowMs() - started;

// The process clock follows the TestClock: real time plus how far the test
// moved it. Dates built from a value are left alone.
class ShiftedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) {
      super(RealDate.now() + offset());
    } else {
      super(...(args as [number]));
    }
  }
  static override now() {
    return RealDate.now() + offset();
  }
}
globalThis.Date = ShiftedDate as DateConstructor;

type Signer = "user" | "device" | "bot";
/**
 * hide: the double answers 404 for an expired credential; serve: it returns
 * it; renewed: hide, but the signer's key got a new credential before the
 * sync, as a sign-in after coming back online gives it.
 */
type Lookup = "hide" | "serve" | "renewed";
type Result = {
  signer: Signer;
  expiredLookup: Lookup;
  auth: "off" | "on+offlineCredentials";
  beforeExpiry: string;
  afterExpiry: string;
  deadLetters: string[];
  refusals: string[];
};

async function scenario(
  signer: Signer,
  expiredLookup: Lookup,
  auth: Result["auth"],
): Promise<Result> {
  clock = new TestClock(RealDate.now());
  started = clock.nowMs();
  const renown = await RenownDouble.start({
    expired: expiredLookup === "serve" ? "serve" : "hide",
  });
  const kind: IdentityKind = signer === "device" ? "device" : "user";
  const writer = await renown.identity(`q37-${signer}`, kind);
  const stateDir = path.join(
    REPO_ROOT,
    "tests",
    ".data",
    `q37-${RealDate.now()}`,
  );
  mkdirSync(stateDir, { recursive: true });
  const refusals: string[] = [];
  const originalWarn = console.warn;
  const pair = await startTwoReactors({
    renown,
    user: writer,
    documentModels: [Spike],
    switchboard: {
      signInAs: "q37-bot",
      package: { documentModels: `${REPO_ROOT}/spikes/q18/model/index.ts` },
      logLevel: "warn",
      ...(auth === "off"
        ? {}
        : {
            auth: {
              enabled: true,
              requireAuthenticatedCaller: true,
              offlineCredentials: true,
              stateDir,
              admins: [writer.address],
            } as object,
          }),
    },
  });
  console.warn = (...args: unknown[]) => {
    const line = args.map(String).join(" ");
    const refused = /Signature refused: (\{.*\})/.exec(line);
    if (refused) {
      const {
        code,
        path: where,
        reason,
      } = JSON.parse(refused[1] ?? "{}") as {
        code: string;
        path: string;
        reason: string;
      };
      refusals.push(
        `${code} on ${where}: ${reason.replace(/^action [^:]+: /, "")}`,
      );
    } else if (/Dead letter|401/.test(line)) {
      refusals.push(line.slice(0, 200));
    }
  };
  try {
    const drive = await pair.switchboard.client.write.drives.create({
      global: { name: "q37" },
      slug: "q37",
    });
    await drive.readable;
    await pair.peer.attachDrive(drive.documentId);
    const created = await pair.switchboard.client.write.drives.addFile(
      drive.documentId,
      await pair.switchboard.client.read.newDocument(
        Spike.documentModel.global.id,
        { name: "q37" },
      ),
    );
    await created.readable;
    const documentId = created.documentId;
    await pair.settle([drive.documentId, documentId]);

    const write = async (by: number) => {
      const client =
        signer === "bot" ? pair.switchboard.client : pair.peer.client;
      const handle = await client.write.execute(documentId, "main", [
        Spike.actions.increment({ by }),
      ] as never);
      await handle.readable;
    };

    pair.peer.link.online = false;
    clock.advance(Number(DAY));
    await write(1);
    clock.advance(7 * DAY);
    await write(100);
    if (expiredLookup === "renewed") {
      if (signer === "bot") {
        await renown.issue(
          testWallet("q37-bot"),
          pair.switchboard.identity.appKey,
          "switchboard",
        );
      } else {
        await renown.issue(writer.wallet, writer.appKey, writer.appName);
      }
    }
    pair.peer.link.online = true;
    // The bot's operations are read by a Connect started after the expiry,
    // another key of the same admin: the first peer cached the bot key's
    // verdict at day 0.
    if (signer === "bot") {
      const fresh = await pair.addPeer(
        "fresh",
        await renown.identity(`q37-${signer}`, "user"),
      );
      await fresh.attachDrive(drive.documentId);
    }
    await pair
      .settle([drive.documentId, documentId], {
        timeoutMs: 45_000,
        stallMs: 20_000,
      })
      .catch((error: unknown) => refusals.push(String(error).slice(0, 200)));

    const seen = await pair.observe(documentId);
    const receiver = signer === "bot" ? seen.fresh : seen.switchboard;
    const outcome = (by: number) => {
      const op = receiver?.operations.find(
        (o) => o.type === "INCREMENT" && (o.input as { by: number }).by === by,
      );
      if (!op) {
        return "missing";
      }
      return op.error ? `stored with error: ${op.error}` : "accepted";
    };
    return {
      signer,
      expiredLookup,
      auth,
      beforeExpiry: outcome(1),
      afterExpiry: outcome(100),
      deadLetters: [
        ...(seen.switchboard?.deadLetters ?? []),
        ...(seen.peer?.deadLetters ?? []),
        ...(seen.fresh?.deadLetters ?? []),
      ].map((d) => `${d.errorSource}: ${d.errorMessage}`.slice(0, 200)),
      refusals: [...new Set(refusals)].slice(0, 3),
    };
  } finally {
    console.warn = originalWarn;
    await pair.stop();
    await renown.stop();
    rmSync(stateDir, { recursive: true, force: true });
  }
}

const results: Result[] = [];
const only = process.argv[2];
for (const signer of ["user", "device", "bot"] as const) {
  if (only && only !== signer) {
    continue;
  }
  for (const expiredLookup of ["hide", "serve", "renewed"] as const) {
    for (const auth of ["off", "on+offlineCredentials"] as const) {
      const result = await scenario(signer, expiredLookup, auth);
      results.push(result);
      console.log(
        `${signer.padEnd(6)} ${expiredLookup.padEnd(5)} ${auth.padEnd(22)} before: ${result.beforeExpiry}; after: ${result.afterExpiry}${result.deadLetters.length > 0 ? `; dead letters: ${result.deadLetters.join(" | ")}` : ""}${result.refusals.length > 0 ? `; log: ${result.refusals.join(" | ")}` : ""}`,
      );
    }
  }
}
globalThis.Date = RealDate;
writeFileSync(
  path.join(REPO_ROOT, "spikes", "q37", "last-run.json"),
  `${JSON.stringify({ ranAt: new RealDate().toISOString(), powerhouse: "6.3.0-dev.17", results }, null, 2)}\n`,
);
process.exit(0);
