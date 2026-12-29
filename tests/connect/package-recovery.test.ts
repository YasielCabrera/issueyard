/** @module-tag slow */
import {
  allIssues,
  openIssue,
  issueTitle,
  pendingChanges,
} from "./workspace.js";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { positionalOperations } from "@powerhousedao/shared/document-model";
import { expect, it } from "vitest";
import { localTitleIds } from "./member.js";
import { readOperations } from "../harness/two-reactors/index.js";
import { startTracker } from "../harness/tracker/index.js";
import {
  reconnect,
  requireOfflineFiles,
  installAndOpen,
  observe,
  packFixture,
  serveConnect,
} from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;
// Use a second tag with the same model fingerprints, as in a patch release.
// All browser modules, hashes and the worker come from the real archive.
function secondTag(first: string, target: string, version: string) {
  cpSync(first, target, { recursive: true });
  for (const file of ["package.json", "dist/offline-assets.json"]) {
    const path = join(target, file);
    const body = JSON.parse(readFileSync(path, "utf8")) as { version: string };
    writeFileSync(path, JSON.stringify({ ...body, version }));
  }
  return target;
}

const install = (page: Page, version: string) =>
  page.evaluate(async (version) => {
    const manager = (
      window as unknown as {
        ph: {
          vetraPackageManager: {
            addPackage(spec: string): Promise<{ type: string }>;
            getPackageVersion(name: string): string;
          };
        };
      }
    ).ph.vetraPackageManager;
    const { type } = await manager.addPackage("issueyard@" + version);
    return { type, installed: manager.getPackageVersion("issueyard") };
  }, version);

it.skipIf(!host)(
  "preserves signed offline edits through an upgrade and a rollback",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-update-"));
    const tracker = await startTracker();
    const alice = await tracker.identity("alice");
    tracker.renown.account("alice");
    const ws = await tracker.createWorkspace(alice, "south");
    const project = await tracker.createProject(alice, ws, "APP");
    const id = await tracker.createIssue(ws, project, "On the owner");
    const info = await tracker.call<{ serverInfo: { appKey: string } }>(
      "{serverInfo {appKey}}",
      {},
      alice,
    );
    const home = {
      homeUrl: tracker.switchboard.url,
      appKey: info.data!.serverInfo.appKey,
    };
    const archive = packFixture(join(tmp, "npm"));
    const next = "9.8.7";
    const release = JSON.parse(
      readFileSync(join(archive, "dist/offline-assets.json"), "utf8"),
    ) as { version: string };
    const site = await serveConnect({
      site: resolve(host!, ".ph/connect-build/dist"),
      archive,
      separateRegistry: true,
      additional: { [next]: secondTag(archive, join(tmp, "next"), next) },
      renown: tracker.renown.url,
      home,
    });
    const start = (offline = false) =>
      chromium.launchPersistentContext(join(tmp, "profile"), {
        headless: true,
        channel: "chromium",
        serviceWorkers: "allow",
        ...site.network.profile(offline),
      });
    let browser = await start();
    let page = await browser.newPage();
    const logs = [observe(page)];
    const currentVersion = () =>
      page.evaluate(() =>
        (
          window as unknown as {
            ph: {
              vetraPackageManager: { getPackageVersion(name: string): string };
            };
          }
        ).ph.vetraPackageManager.getPackageVersion("issueyard"),
      );
    const open = async (url: string, offline: boolean) => {
      await browser.close();
      browser = await start(offline);
      page = await browser.newPage();
      logs.push(observe(page));
      await page.goto(url);
      await requireOfflineFiles(page);
    };
    try {
      expect(site.registryOrigin).not.toBe(site.origin);
      await installAndOpen(
        page,
        site,
        "alice",
        tracker.switchboard.url + "/d/" + ws.driveId,
      );
      await requireOfflineFiles(page);
      await allIssues(page);
      await openIssue(page, "On the owner");
      const url = page.url();
      expect(await currentVersion()).toBe(release.version);
      let previous = "On the owner";
      let accepted: string[] = [];
      for (const [version, title] of [
        [next, "Carried through update"],
        [release.version, "Carried through rollback"],
      ] as const) {
        await site.network.setOffline(browser, true);
        await page.getByLabel("Title", { exact: true }).fill(title);
        await issueTitle(page).press("Enter");
        await page
          .getByText(/changes? not synced yet/)
          .first()
          .waitFor();
        const queued = await localTitleIds(page, id);
        expect(queued).toHaveLength(accepted.length + 1);
        expect(queued).toEqual(expect.arrayContaining(accepted));
        expect(page.url()).toBe(url);
        expect(await localTitleIds(page, id)).toEqual(queued);
        expect(
          await page.getByLabel("Title", { exact: true }).inputValue(),
        ).toBe(title);

        // Permit the registry while the owner remains unreachable to both
        // the page and the worker. Neither can deliver the edit before restart.
        site.network.ownerOffline = true;
        await site.network.setOffline(browser, false);
        expect(await install(page, version)).toEqual({
          type: "success",
          installed: version,
        });
        await requireOfflineFiles(page);
        await site.network.setOffline(browser, true);
        await open(url, true);
        expect(await currentVersion()).toBe(version);
        expect(
          await page.getByLabel("Title", { exact: true }).inputValue(),
        ).toBe(title);
        expect(await localTitleIds(page, id)).toEqual(queued);
        expect(
          (await tracker.switchboard.client.read.get(id)).state,
        ).toMatchObject({
          global: { title: previous },
        });

        site.network.ownerOffline = false;
        await site.network.setOffline(browser, false);
        await reconnect(page);
        await expect
          .poll(
            async () => (await tracker.switchboard.client.read.get(id)).state,
            { timeout: 60000 },
          )
          .toMatchObject({ global: { title } });
        await expect
          .poll(() => pendingChanges(page), { timeout: 30000 })
          .toEqual([]);
        const history = await readOperations(tracker.switchboard.client, id);
        const changes = history.filter((op) => op.type === "SET_TITLE");
        // The log retains the original and replayed rows after a reorder.
        // Check every signed ID, then count each application after rewinds.
        expect([...new Set(changes.map((op) => op.actionId))].sort()).toEqual(
          queued,
        );
        const applied = positionalOperations(history)
          .filter((op) => op.type === "SET_TITLE")
          .map((op) => op.actionId);
        expect(applied.sort()).toEqual(queued);
        for (const change of changes)
          expect(change).toMatchObject({
            error: null,
            signerAddress: alice.address.toLowerCase(),
          });
        accepted = queued;
        previous = title;
      }
      expect(site.network.sentAuthorizationTo(site.registryOrigin)).toBe(false);
    } catch (error) {
      const status = await page
        .evaluate(async () => {
          const sync = (
            window as unknown as {
              ph: {
                reactorClientModule: {
                  reactorModule: {
                    syncModule: {
                      syncManager: { inspectRemotes(): Promise<unknown> };
                    };
                  };
                };
              };
            }
          ).ph.reactorClientModule.reactorModule.syncModule.syncManager;
          return sync.inspectRemotes();
        })
        .catch((error) => String(error));
      console.error("recovery remote", JSON.stringify(status));
      console.error(
        "package recovery",
        await page
          .locator("body")
          .innerText()
          .catch(() => ""),
        logs.at(-1)?.slice(-16),
      );
      throw error;
    } finally {
      await browser.close();
      await site.stop();
      await tracker.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  420_000,
);
