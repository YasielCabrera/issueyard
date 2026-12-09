/** @module-tag slow */
// 15 criterion 14 on the desktop host in CI mode: a seeded desktop is
// started by a release that finds the stores of another one. No previous
// build exists to install over (this is 1.0.0), so the "previous release" is
// the same build with `version.json` rewritten to 0.9.0. That proves the
// copy, the migration start and the data's survival across the starts, not
// that two different builds read each other's stores: the nightly test that
// builds the last `v*` tag starts once a second release exists, and
// installer-over-installer is on the release checklist. Five stack starts, so
// it runs locally and in the nightly `slow` job. Opt-in like stack.test.ts:
// `pnpm test:desktop` sets ISSUEYARD_STACK_TESTS=1.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.ts";
import { seededDesktop, type Seeded, waitFor } from "./seeded-desktop.ts";
import {
  buildDesktopStack,
  freshDataDir,
  projectRoot,
  startDesktopStack,
  startPhRun,
} from "./stack.ts";

const switchboardPort = Number(
  process.env.ISSUEYARD_TEST_SWITCHBOARD_PORT ?? 17879,
);
const connectPort = Number(process.env.ISSUEYARD_TEST_CONNECT_PORT ?? 16879);
const START = 180_000;

const running = (
  JSON.parse(readFileSync(path.join(projectRoot, "package.json"), "utf8")) as {
    version: string;
  }
).version;
const PREVIOUS = "0.9.0";
describe.skipIf(!process.env.ISSUEYARD_STACK_TESTS)(
  "installing a release over the previous one",
  () => {
    let renown: RenownDouble;
    let owner: TestIdentity;
    const dataDir = freshDataDir("upgrade-install");
    const issueyard = path.join(dataDir, ".ph", "issueyard");
    const copy = path.join(issueyard, "previous", PREVIOUS);
    const options = () => ({
      switchboardPort,
      connectPort,
      dataDir,
      keepDataDir: true,
      renownUrl: renown.url,
    });
    const versionFile = path.join(issueyard, "version.json");
    const record = () =>
      JSON.parse(readFileSync(versionFile, "utf8")) as Record<string, unknown>;

    beforeAll(async () => {
      buildDesktopStack();
      renown = await RenownDouble.start();
      owner = await renown.identity("owner");
      renown.account("owner");
    }, 600_000);
    afterAll(async () => {
      await renown?.stop();
      rmSync(dataDir, { recursive: true, force: true });
    }, 60_000);

    const { seed, expectDataIntact } = seededDesktop({
      renown: () => renown,
      owner: () => owner,
    });

    // AC 15-14
    it(
      "keeps every issue, comment and attachment, migrates at the first start and keeps a copy until the next successful one",
      async () => {
        let seeded: Seeded;
        let stack = await startDesktopStack(options());
        try {
          seeded = await seed(stack);
          await expectDataIntact(stack, seeded);
        } finally {
          await stack.stop();
        }
        expect(record()).toEqual({
          version: running,
          lastGoodVersion: running,
        });
        expect(existsSync(path.join(issueyard, "previous"))).toBe(false);

        // The previous release's last start.
        writeFileSync(
          versionFile,
          JSON.stringify({ version: PREVIOUS, lastGoodVersion: PREVIOUS }),
        );

        // A start that dies after the copy and before it is ready keeps it.
        const dying = await startPhRun({
          args: [
            "desktop",
            "--switchboard-port",
            String(switchboardPort),
            "--connect-port",
            String(connectPort),
          ],
          readyUrls: [],
          dataDir,
          env: {
            ISSUEYARD_CONNECT_PORT: String(connectPort),
            RENOWN_URL: renown.url,
          },
        });
        await waitFor(
          async () =>
            dying.log().includes('"event":"stores_copied"') ? true : undefined,
          "the copy of the stores",
          START,
        );
        await dying.stop();
        expect(dying.log()).not.toContain('"event":"upgrade_succeeded"');
        expect(record()).toMatchObject({
          version: PREVIOUS,
          pendingUpgrade: { from: PREVIOUS, to: running },
        });
        expect(existsSync(path.join(copy, "reactor-storage"))).toBe(true);
        expect(existsSync(path.join(copy, "read-storage"))).toBe(true);
        writeFileSync(path.join(copy, "marker"), "made before the crash");

        // The first complete start of the new release: data intact, copy kept.
        stack = await startDesktopStack(options());
        try {
          expect(stack.log()).not.toContain('"event":"stores_copied"');
          expect(stack.log()).toContain('"event":"upgrade_succeeded"');
          expect(readFileSync(path.join(copy, "marker"), "utf8")).toBe(
            "made before the crash",
          );
          await expectDataIntact(stack, seeded);
        } finally {
          await stack.stop();
        }
        expect(record()).toEqual({
          version: running,
          lastGoodVersion: running,
        });
        expect(existsSync(copy)).toBe(true);

        // The next start removes the copy; the data is still there.
        stack = await startDesktopStack(options());
        try {
          expect(stack.log()).toContain('"event":"previous_stores_removed"');
          expect(existsSync(path.join(issueyard, "previous"))).toBe(false);
          await expectDataIntact(stack, seeded);
        } finally {
          await stack.stop();
        }
      },
      6 * START,
    );
  },
);
