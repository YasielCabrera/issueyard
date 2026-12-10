/** @module-tag slow */
// 15 criteria 20, 22, 28 and 30 on the desktop host in CI mode: a seeded
// desktop asks for a backup, the next start makes it, a fresh data folder
// restored from it by hand starts with the same bot key and the same data,
// and the desktop restored in the app from the list of backups loses what was
// made after it. The
// shell's restart is the test's stop and start here; the window half is on
// the release checklist (15-23, 15-29). Five stack starts, so it runs
// locally and in the nightly `slow` job. Opt-in like stack.test.ts: `pnpm
// test:desktop` sets ISSUEYARD_STACK_TESTS=1.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.ts";
import { seedTracker } from "../../scripts/seed/tracker.js";
import { seededDesktop, waitFor, type Seeded } from "./seeded-desktop.ts";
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
    const { seed, expectDataIntact, listIssues } = seededDesktop({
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

    async function backupRoute(
      stack: DesktopStack,
      init: RequestInit = {},
      route = "backup",
    ) {
      const headers = new Headers(init.headers);
      headers.set("authorization", `Bearer ${await owner.bearerToken()}`);
      headers.set("origin", stack.connectUrl);
      return fetch(`${stack.switchboardUrl}/api/issueyard/bootstrap/${route}`, {
        ...init,
        headers,
      });
    }

    /** A new workspace with one numbered issue, as the owner. */
    async function seedAnother(stack: DesktopStack, seedNumber: number) {
      const { workspaceId, projectIds } = await seedTracker(
        { url: stack.switchboardUrl, owner, renown },
        { seed: seedNumber, issues: 1, projects: 1, members: 0 },
      );
      const [row] = await waitFor(async () => {
        const rows = await listIssues(stack, workspaceId, projectIds[0]);
        return rows[0]?.key ? rows : undefined;
      }, "a numbered issue");
      return { workspaceId, projectId: projectIds[0], issueId: row.id };
    }

    // Shared by the in-app restore below, which goes on from this test's data.
    let seededFirst: Seeded | undefined;
    let keyFirst: string | undefined;
    let backupFirst: string | undefined;

    // AC 15-20
    // AC 15-22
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
        seededFirst = seeded;
        keyFirst = key;
        backupFirst = backup;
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

    // AC 15-28
    it(
      "restores in the app at the next start, without what was made after the backup",
      async () => {
        expect(backupFirst).toBeTruthy();
        let stack = await startDesktopStack(options(dataDir));
        let after: Awaited<ReturnType<typeof seedAnother>>;
        try {
          after = await seedAnother(stack, 2215);
          // AC 15-30: About lists the backup made into the folder picked.
          const listed = (await (
            await backupRoute(stack, {}, "restore")
          ).json()) as {
            backups: { path: string; refusal: unknown }[];
          };
          const source = listed.backups.find(
            (backup) => backup.path === backupFirst,
          );
          expect(source).toMatchObject({ refusal: null });
          const checked = await backupRoute(
            stack,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ source: source!.path, check: true }),
            },
            "restore",
          );
          expect(checked.status).toBe(200);
          expect(await checked.json()).toMatchObject({
            backup: { path: backupFirst, sameKey: true },
          });
          const requested = await backupRoute(
            stack,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ source: source!.path }),
            },
            "restore",
          );
          expect(requested.status).toBe(202);
        } finally {
          await stack.stop();
        }

        stack = await startDesktopStack(options(dataDir));
        try {
          expect(stack.log()).toContain('"event":"restore_made"');
          const state = (await (
            await backupRoute(stack, {}, "restore")
          ).json()) as {
            last: { ok: boolean; before: string };
            backups: { path: string; beforeRestore: boolean }[];
          };
          expect(state.last.ok).toBe(true);
          // The data from before is listed, to undo the restore.
          expect(state.backups).toContainEqual(
            expect.objectContaining({
              path: state.last.before,
              beforeRestore: true,
            }),
          );
          expect(await appKey(stack)).toBe(keyFirst);
          await expectDataIntact(stack, seededFirst!);
          expect(
            await listIssues(stack, after!.workspaceId, after!.projectId),
          ).toEqual([]);
          const store = path.join(state.last.before, ".ph", "reactor-storage");
          expect(holds(store, after!.issueId)).toBe(true);
          expect(
            holds(path.join(dataDir, ".ph", "reactor-storage"), after!.issueId),
          ).toBe(false);

          // The restored desktop numbers what it makes next.
          await seedAnother(stack, 2216);
        } finally {
          await stack.stop();
        }
      },
      3 * START,
    );
  },
);

/** Whether a file under `folder` holds `text`, as a closed store does. */
function holds(folder: string, text: string): boolean {
  const needle = Buffer.from(text);
  const visit = (target: string): boolean => {
    if (statSync(target).isDirectory())
      return readdirSync(target).some((name) => visit(path.join(target, name)));
    return readFileSync(target).includes(needle);
  };
  return visit(folder);
}
