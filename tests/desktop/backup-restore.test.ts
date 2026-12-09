/** @module-tag slow */
// 15 criteria 19 and 21 on the desktop host in CI mode: a seeded desktop asks
// for a backup, the next start makes it, and a fresh data folder restored
// from it by hand starts with the same bot key and the same data. The shell's
// restart is the test's stop and start here; the window half is on the
// release checklist (15-22). Three stack starts, so it runs locally and in
// the nightly `slow` job. Opt-in like stack.test.ts: `pnpm test:desktop`
// sets ISSUEYARD_STACK_TESTS=1.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.ts";
import { seededDesktop, type Seeded } from "./seeded-desktop.ts";
import {
  buildDesktopStack,
  freshDataDir,
  startDesktopStack,
  type DesktopStack,
} from "./stack.ts";

const switchboardPort = Number(
  process.env.ISSUEYARD_TEST_SWITCHBOARD_PORT ?? 17879,
);
const connectPort = Number(process.env.ISSUEYARD_TEST_CONNECT_PORT ?? 16879);
const START = 180_000;

describe.skipIf(!process.env.ISSUEYARD_STACK_TESTS)(
  "a desktop backup and a restore by hand",
  () => {
    let renown: RenownDouble;
    let owner: TestIdentity;
    const dataDir = freshDataDir("backup-source");
    const restored = freshDataDir("backup-restored");
    const destination = freshDataDir("backup-destination");
    const options = (dir: string) => ({
      switchboardPort,
      connectPort,
      dataDir: dir,
      keepDataDir: true,
      renownUrl: renown.url,
    });
    const { seed, expectDataIntact } = seededDesktop({
      renown: () => renown,
      owner: () => owner,
    });

    beforeAll(async () => {
      buildDesktopStack();
      renown = await RenownDouble.start();
      owner = await renown.identity("owner");
      renown.account("owner");
      mkdirSync(destination, { recursive: true });
    }, 600_000);
    afterAll(async () => {
      await renown?.stop();
      for (const dir of [dataDir, restored, destination])
        rmSync(dir, { recursive: true, force: true });
    }, 60_000);

    async function appKey(stack: DesktopStack): Promise<string> {
      const response = await fetch(
        `${stack.switchboardUrl}/graphql/issueyard`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${await owner.bearerToken()}`,
          },
          body: JSON.stringify({ query: "{ serverInfo { appKey } }" }),
        },
      );
      const body = (await response.json()) as {
        data?: { serverInfo: { appKey: string } };
      };
      expect(body.data?.serverInfo.appKey).toBeTruthy();
      return body.data!.serverInfo.appKey;
    }

    async function backupRoute(stack: DesktopStack, init: RequestInit = {}) {
      const headers = new Headers(init.headers);
      headers.set("authorization", `Bearer ${await owner.bearerToken()}`);
      headers.set("origin", stack.connectUrl);
      return fetch(`${stack.switchboardUrl}/api/issueyard/bootstrap/backup`, {
        ...init,
        headers,
      });
    }

    // AC 15-19
    // AC 15-21
    it(
      "makes the backup at the next start, and a folder restored from it starts with the same key and data",
      async () => {
        let stack = await startDesktopStack(options(dataDir));
        let seeded: Seeded;
        let key: string;
        try {
          seeded = await seed(stack);
          key = await appKey(stack);
          const requested = await backupRoute(stack, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ destination }),
          });
          expect(requested.status).toBe(202);
        } finally {
          await stack.stop();
        }

        // The shell's restart: the stores closed, then a start.
        stack = await startDesktopStack(options(dataDir));
        try {
          expect(stack.log()).toContain('"event":"backup_made"');
          const state = (await (await backupRoute(stack)).json()) as {
            last: { ok: boolean; path: string };
            pending: unknown;
          };
          expect(state.last.ok).toBe(true);
          expect(state.pending).toBeNull();
          await expectDataIntact(stack, seeded);
        } finally {
          await stack.stop();
        }

        const [made] = readdirSync(destination);
        const backup = path.join(destination, made);
        const ph = path.join(backup, ".ph");
        expect(made).toMatch(/^issueyard-backup-\d{8}-\d{6}$/);
        for (const item of [
          "reactor-storage",
          "read-storage",
          "attachments",
          ".keypair.json",
          ".renown.json",
          "issueyard/install.json",
        ])
          expect(existsSync(path.join(ph, item)), item).toBe(true);
        expect(existsSync(path.join(ph, "issueyard", "secrets.json"))).toBe(
          false,
        );
        expect(
          JSON.parse(readFileSync(path.join(backup, "backup.json"), "utf8")),
        ).toMatchObject({ format: 1, app: "issueyard" });

        // Restore by hand into a fresh data folder (15 "Restore by hand").
        mkdirSync(restored, { recursive: true });
        cpSync(ph, path.join(restored, ".ph"), { recursive: true });
        stack = await startDesktopStack(options(restored));
        try {
          expect(await appKey(stack)).toBe(key!);
          await expectDataIntact(stack, seeded);
        } finally {
          await stack.stop();
        }
      },
      4 * START,
    );
  },
);
