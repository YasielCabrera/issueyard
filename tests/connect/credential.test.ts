/** @module-tag slow */
import { allIssues, card, issueTitle, pendingChanges } from "./workspace.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { expect, it } from "vitest";
import { startTracker } from "../harness/tracker/index.js";
import {
  installAndOpen,
  observe,
  packFixture,
  requireOfflineFiles,
  serveConnect,
} from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;

it.skipIf(!host)(
  "opens an unvisited issue offline after eight days and preserves a draft across credential expiry",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-expiry-"));
    const tracker = await startTracker();
    tracker.renown.setLifetimeDays(30);
    const alice = await tracker.identity("alice");
    tracker.renown.account("alice");
    const ws = await tracker.createWorkspace(alice, "expiry");
    const project = await tracker.createProject(alice, ws, "EXP");
    const id = await tracker.createIssue(ws, project, "Unvisited");
    const info = await tracker.call<{ serverInfo: { appKey: string } }>(
      "{serverInfo {appKey}}",
      {},
      alice,
    );
    const home = {
      homeUrl: tracker.switchboard.url,
      appKey: info.data!.serverInfo.appKey,
    };
    const site = await serveConnect({
      site: resolve(host!, ".ph/connect-build/dist"),
      archive: packFixture(join(tmp, "npm")),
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
    let logs = observe(page);
    try {
      await installAndOpen(
        page,
        site,
        "alice",
        tracker.switchboard.url + "/d/" + ws.driveId,
      );
      await allIssues(page);
      site.network.expireNextSyncToken();
      await page.evaluate(() => {
        const { syncManager } = (
          window as unknown as {
            ph: {
              reactorClientModule: {
                reactorModule: {
                  syncModule: {
                    syncManager: {
                      list(): { meta: { name: string } }[];
                      triggerPull(name: string): void;
                    };
                  };
                };
              };
            };
          }
        ).ph.reactorClientModule.reactorModule.syncModule;
        for (const { meta } of syncManager.list())
          syncManager.triggerPull(meta.name);
      });
      await card(page, "Unvisited").waitFor({ timeout: 18000 });
      // The owner's read-only preview can show the row while the first
      // signed request is still in flight. Wait for the browser's copy.
      await page
        .locator("[data-issueyard-preview]")
        .waitFor({ state: "hidden", timeout: 60000 });
      await expect
        .poll(() => site.network.expiredRequestRejected, { timeout: 20000 })
        .toBe(true);
      await requireOfflineFiles(page);
      const url = new URL(page.url());
      url.searchParams.set("iyIssue", id);
      const expires = await page.evaluate(() =>
        Date.parse(
          (
            window as unknown as {
              ph: {
                renown: { user: { credential: { expirationDate: string } } };
              };
            }
          ).ph.renown.user.credential.expirationDate,
        ),
      );
      const dayEight = Date.now() + 8 * 86400000;
      expect(expires).toBeGreaterThan(dayEight);
      await browser.close();
      browser = await start(true);
      page = await browser.newPage();
      logs = observe(page);
      await page.clock.setFixedTime(dayEight);
      await page.goto(url.href);
      const title = page.getByLabel("Title", { exact: true });
      expect(await title.inputValue()).toBe("Unvisited");
      await requireOfflineFiles(page);
      await title.fill("Still my draft");
      await page.clock.setFixedTime(expires + 1000);
      await issueTitle(page).press("Enter");
      await page
        .getByText("Sign in again before saving.", { exact: false })
        .waitFor();
      expect(await title.inputValue()).toBe("Still my draft");
      expect(await pendingChanges(page)).toEqual([]);
      const read = async () =>
        (
          (await tracker.switchboard.client.read.get(id)).state as unknown as {
            global: { title: string };
          }
        ).global.title;
      expect(await read()).toBe("Unvisited");
      // Restore real time and reopen a browser with a valid credential.
      // Draft recovery is independent of credential renewal and sends nothing.
      await browser.close();
      browser = await start();
      page = await browser.newPage();
      logs = observe(page);
      await page.goto(url.href);
      expect(await page.getByLabel("Title", { exact: true }).inputValue()).toBe(
        "Still my draft",
      );
      expect(await read()).toBe("Unvisited");
      await issueTitle(page).press("Enter");
      await expect.poll(read, { timeout: 60000 }).toBe("Still my draft");
      await expect
        .poll(() => pendingChanges(page), { timeout: 30000 })
        .toEqual([]);
      expect(
        (
          await tracker.switchboard.client.read.getOperations(id, {
            scopes: ["global"],
          })
        ).results.filter((op) => op.action.type === "SET_TITLE"),
      ).toHaveLength(1);
    } catch (error) {
      console.error(
        "credential fixture",
        await page
          .locator("body")
          .innerText()
          .catch(() => ""),
        logs.slice(-14),
      );
      throw error;
    } finally {
      await browser.close();
      await site.stop();
      await tracker.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  300000,
);
