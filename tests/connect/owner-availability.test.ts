/** @module-tag slow */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { startTracker } from "../harness/tracker/index.js";
import { localTitle } from "./member.js";
import {
  installAndOpen,
  observe,
  pageText,
  packFixture,
  serveConnect,
} from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;

it.skipIf(!host)(
  "reports an unavailable owner API even while Reactor continues to sync",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-availability-"));
    const tracker = await startTracker();
    tracker.renown.account("alice");
    const alice = await tracker.identity("alice");
    const workspace = await tracker.createWorkspace(alice, "south");
    const project = await tracker.createProject(alice, workspace, "APP");
    const initial = await tracker.createIssue(workspace, project, "First copy");
    const site = await serveConnect({
      site: resolve(host!, ".ph/connect-build/dist"),
      archive: packFixture(join(tmp, "npm")),
      renown: tracker.renown.url,
      home: {
        homeUrl: tracker.switchboard.url,
        appKey: tracker.switchboard.identity.appKey,
      },
    });
    const browser = await site.launch(join(tmp, "profile"));
    const page = await browser.newPage();
    const logs = observe(page);
    page.setDefaultTimeout(15000);
    try {
      await installAndOpen(
        page,
        site,
        "alice",
        tracker.switchboard.url + "/d/" + workspace.driveId,
      );
      const app = page.locator(".iy-workspace");
      const sidebar = app.locator("nav");
      await app
        .locator("[data-slot=shell-content]")
        .waitFor({ timeout: 18000 });
      await sidebar
        .getByRole("link", { name: "All issues", exact: true })
        .click({ timeout: 22000 });
      await app
        .locator("main")
        .getByText("First copy", { exact: true })
        .first()
        .waitFor();
      expect(await app.getByTestId("workspace-switcher").count()).toBe(0);
      const createProject = app.getByRole("button", { name: "New project" });
      await expect
        .poll(() => createProject.isEnabled(), { timeout: 60000 })
        .toBe(true);
      await expect
        .poll(() => localTitle(page, initial), { timeout: 60000 })
        .toBe("First copy");
      await site.network.setOffline(browser, true);
      await app.getByText("Offline", { exact: true }).first().waitFor();
      site.network.apiDenied = true;
      await site.network.setOffline(browser, false);
      await expect
        .poll(() => site.network.deniedRequests, { timeout: 25000 })
        .toBeGreaterThan(0);
      const failure = app
        .getByText("Can’t reach the server", { exact: true })
        .last();
      await failure.waitFor({ timeout: 12000 });
      expect(await createProject.isEnabled()).toBe(false);
      const second = await tracker.createIssue(
        workspace,
        project,
        "Sync still works",
      );
      await expect
        .poll(() => localTitle(page, second), { timeout: 60000 })
        .toBe("Sync still works");
      expect(await failure.isVisible()).toBe(true);
      await app
        .locator("main")
        .getByText("Sync still works", { exact: true })
        .first()
        .click();
      await page.getByLabel("Title", { exact: true }).first().waitFor();
      await expect
        .poll(() => new URL(page.url()).searchParams.get("iyIssue"))
        .toBe(second);
      await page.keyboard.press("Escape");
      await app
        .locator('[data-slot="issue-panel"]')
        .waitFor({ state: "hidden" });
      site.network.apiDenied = false;
      await app.getByRole("button", { name: "Retry connection" }).click();
      await failure.waitFor({ state: "hidden", timeout: 25000 });
      expect(await createProject.isEnabled()).toBe(true);
      expect(await localTitle(page, initial)).toBe("First copy");
    } catch (error) {
      console.error(await pageText(page), logs.slice(-12));
      throw error;
    } finally {
      await browser.close();
      await site.stop();
      await tracker.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  360000,
);
