/** @module-tag slow */
// 04 "Offline and credential expiry", Q37 (docs/spikes/q37/README.md):
// Connect keeps its key, so after a new sign-in the owner accepts everything
// that key signed offline, including writes made after its credential
// expired. Observed on 6.3.0-dev.17 with the Renown double, both when it
// hides expired credentials (404) and when it serves them. What the real
// Renown answers for an expired credential is a manual check.
//
// Powerhouse and the Renown SDK read Date.now() directly, so the TestClock
// drives a Date that runs at real speed plus the clock's offset.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TestClock } from "../harness/clock/index.js";
import { RenownDouble } from "../harness/renown/index.js";
import { Spike } from "../harness/spike-model/index.js";
import { REPO_ROOT } from "../harness/switchboard/index.js";
import { startTwoReactors } from "../harness/two-reactors/index.js";

const DAY = 24 * 60 * 60 * 1000;
const RealDate = Date;

function processDateFollows(clock: TestClock) {
  const startedMs = clock.nowMs();
  const now = () => RealDate.now() + clock.nowMs() - startedMs;
  class ShiftedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(now());
      else super(...(args as [number]));
    }
    static override now() {
      return now();
    }
  }
  globalThis.Date = ShiftedDate as DateConstructor;
}

describe("offline writes across a credential expiry", () => {
  let clock: TestClock;

  beforeEach(() => {
    clock = new TestClock(RealDate.now());
    processDateFollows(clock);
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  for (const expired of ["hide", "serve"] as const) {
    it(`the owner accepts both after a new sign-in for the same key (Renown ${expired}s expired credentials)`, async () => {
      const renown = await RenownDouble.start({ expired });
      const writer = await renown.identity("q37-user", "user", {
        issue: false,
      });
      const firstCredential = await renown.issue(
        writer.wallet,
        writer.appKey,
        writer.appName,
      );
      const expiresAt = RealDate.parse(firstCredential.expirationDate ?? "");
      const pair = await startTwoReactors({
        renown,
        user: writer,
        documentModels: [Spike],
        switchboard: {
          signInAs: "q37-bot",
          package: {
            documentModels: `${REPO_ROOT}/tests/harness/spike-model/index.ts`,
          },
        },
      });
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

        const increment = async (by: number) => {
          const handle = await pair.peer.client.write.execute(
            documentId,
            "main",
            [Spike.actions.increment({ by })],
          );
          await handle.readable;
        };
        pair.peer.link.online = false;
        clock.advance(1 * DAY);
        await increment(1);
        clock.advance(7 * DAY);
        await increment(100);
        await renown.issue(writer.wallet, writer.appKey, writer.appName);
        pair.peer.link.online = true;
        await pair.settle([drive.documentId, documentId], {
          timeoutMs: 45_000,
        });

        const owner = (await pair.observe(documentId)).switchboard;
        const increments = owner.operations.filter(
          (operation) => operation.type === "INCREMENT",
        );
        expect(increments).toEqual([
          expect.objectContaining({
            input: { by: 1 },
            error: null,
            signerAddress: writer.address,
            signerAppKey: writer.appKey,
          }),
          expect.objectContaining({
            input: { by: 100 },
            error: null,
            signerAddress: writer.address,
            signerAppKey: writer.appKey,
          }),
        ]);
        const [beforeExpiry, afterExpiry] = increments.map((operation) =>
          RealDate.parse(operation.timestampUtcMs),
        );
        expect(beforeExpiry).toBeLessThan(expiresAt);
        expect(afterExpiry).toBeGreaterThan(expiresAt);
        expect(owner.state).toMatchObject({ global: { counter: 101 } });
        expect(owner.deadLetters).toEqual([]);
      } finally {
        await pair.stop();
        await renown.stop();
      }
    }, 180_000);
  }
});
