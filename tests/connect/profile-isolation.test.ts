/** @module-tag slow */
import { allIssues, openIssue, issueTitle } from "./workspace.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { it, expect } from "vitest";
import { readOperations } from "../harness/two-reactors/index.js";
import { startTracker } from "../harness/tracker/index.js";
import {
  installAndOpen,
  signInToConnect,
  observe,
  packFixture,
  requireOfflineFiles,
  serveConnect,
} from "./site.js";
import { localTitle } from "./member.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;
const logout = async (page: Page) => {
  await page.waitForFunction(
    () => !!(window as { ph?: { renown?: unknown } }).ph?.renown,
  );
  await page
    .evaluate(async () => {
      const ph = (
        window as unknown as { ph: { renown: { logout(): Promise<void> } } }
      ).ph;
      await ph.renown.logout();
    })
    .catch((error) => {
      if (!String(error).includes("Execution context was destroyed"))
        throw error;
    });
};
const signIn = async (page: Page, who: string) => {
  await signInToConnect(page, who);
};

it.skipIf(!host)(
  "keeps an offline edit under its author when another account signs in to the same browser",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-profiles-"));
    const tracker = await startTracker();
    const alice = await tracker.identity("alice");
    const bob = await tracker.identity("bob");
    tracker.renown.account("alice");
    tracker.renown.account("bob");
    const ws = await tracker.createWorkspace(alice, "personal");
    const project = await tracker.createProject(alice, ws, "PER");
    const id = await tracker.createIssue(ws, project, "Alice only");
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
    const start = () =>
      chromium.launchPersistentContext(join(tmp, "profile"), {
        headless: true,
        channel: "chromium",
        serviceWorkers: "allow",
        ...site.network.profile(),
      });
    let browser = await start();
    let page = await browser.newPage();
    const logs = [observe(page)];
    const setup = site.origin;
    const state = async () =>
      (
        (await tracker.switchboard.client.read.get(id)).state as unknown as {
          global: { title: string };
        }
      ).global.title;
    try {
      await installAndOpen(
        page,
        site,
        "alice",
        tracker.switchboard.url + "/d/" + ws.driveId,
      );
      await allIssues(page);
      await openIssue(page, "Alice only");
      await requireOfflineFiles(page);
      const deep = page.url();
      await site.network.setOffline(browser, true);
      await page
        .getByLabel("Title", { exact: true })
        .fill("A private offline edit");
      await issueTitle(page).press("Enter");
      await page
        .getByText(/changes? not synced yet/)
        .first()
        .waitFor();
      // The notice comes first. A sign-out before the edit is stored leaves a draft.
      await expect
        .poll(() => localTitle(page, id))
        .toBe("A private offline edit");
      site.network.ownerOffline = true;
      await site.network.setOffline(browser, false);
      await logout(page);
      await page.goto(setup);
      await signIn(page, "bob");
      site.network.ownerOffline = false;
      await page.goto(deep);
      await page.waitForURL("**/d/personal**");
      await page.waitForTimeout(20000);
      expect(await page.locator(".iy-workspace").count()).toBe(0);
      expect(await page.getByText("Alice only").count()).toBe(0);
      expect(["Alice only", "A private offline edit"]).toContain(await state());
      await logout(page);
      await page.goto(setup);
      await signIn(page, "alice");
      await page.goto(deep);
      await expect
        .poll(
          () =>
            page
              .getByLabel("Title", { exact: true })
              .inputValue({ timeout: 2000 })
              .catch(() => ""),
          { timeout: 45000 },
        )
        .toBe("A private offline edit");
      await expect
        .poll(state, { timeout: 60000 })
        .toBe("A private offline edit");
      const operations = await readOperations(tracker.switchboard.client, id);
      expect(
        operations
          .filter((operation) => operation.type === "SET_TITLE")
          .map((operation) => operation.signerAddress),
      ).toEqual([alice.address.toLowerCase()]);
    } catch (error) {
      for (const tab of browser.pages())
        console.error(
          "tab",
          new URL(tab.url()).pathname,
          await tab
            .locator("body")
            .innerText({ timeout: 2000 })
            .catch(() => ""),
        );
      console.error(
        "Connect",
        logs.map((lines) => lines.slice(-12)),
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
