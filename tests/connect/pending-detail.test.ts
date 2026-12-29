/** @module-tag slow */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { expect, it } from "vitest";
import { startTracker } from "../harness/tracker/index.js";
import { localTitle, signInToApp } from "./member.js";
import { observe, serveConnect } from "./site.js";

it.skipIf(!process.env.ISSUEYARD_CONNECT_FIXTURE)(
  "distinguishes a known issue waiting for Reactor from a missing one and opens it on arrival",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-delayed-"));
    const tracker = await startTracker();
    tracker.renown.account("alice");
    const owner = await tracker.identity("alice");
    const workspace = await tracker.createWorkspace(owner, "south");
    const project = await tracker.createProject(owner, workspace, "APP");
    const initial = await tracker.createIssue(workspace, project, "First copy");
    const site = await serveConnect({
      site: resolve(".ph/connect-build/dist"),
      renown: tracker.renown.url,
      home: {
        homeUrl: tracker.switchboard.url,
        appKey: tracker.switchboard.identity.appKey,
      },
    });
    const browser = await chromium.launchPersistentContext(
      join(tmp, "profile"),
      {
        headless: true,
        channel: "chromium",
        serviceWorkers: "allow",
        ...site.network.profile(false),
      },
    );
    const page = await browser.newPage();
    const errors = observe(page);
    try {
      await signInToApp(page, site.origin, "alice");
      await expect
        .poll(() => localTitle(page, initial), { timeout: 60000 })
        .toBe("First copy");
      site.network.syncPaused = true;
      const title = "Waiting behind other documents";
      const id = await tracker.createIssue(workspace, project, title);
      await expect
        .poll(
          async () => {
            const result = await tracker.call<{
              resolveRef: { issueId: string | null };
            }>(
              'query ($workspace: PHID!) { resolveRef(workspaceId: $workspace, ref: "APP-2") { issueId } }',
              { workspace: workspace.workspaceId },
              owner,
            );
            return result.data?.resolveRef.issueId;
          },
          { timeout: 60000 },
        )
        .toBe(id);
      await page.goto(site.origin + "/south/all");
      await page
        .getByText(title, { exact: true })
        .first()
        .click({ timeout: 45000 });
      await page.getByText("Syncing APP-2", { exact: true }).waitFor();
      expect(await localTitle(page, id)).toBeUndefined();
      expect(await page.getByLabel("Title", { exact: true }).count()).toBe(0);
      await page.goto(site.origin + "/south/issue/APP-999999");
      await page.getByText("Issue not found", { exact: true }).waitFor();
      expect(
        await page.getByText("Syncing APP-2", { exact: true }).count(),
      ).toBe(0);
      await page.goto(site.origin + "/south/issue/APP-2");
      await page.getByText("Syncing APP-2", { exact: true }).waitFor();
      site.network.syncPaused = false;
      const field = page.getByLabel("Title", { exact: true }).first();
      expect(await field.inputValue({ timeout: 90000 })).toBe(title);
      expect(await localTitle(page, id)).toBe(title);
    } catch (error) {
      console.error(
        "delayed issue",
        page.url(),
        await page
          .locator("body")
          .innerText()
          .catch(() => ""),
        errors.slice(-8),
      );
      throw error;
    } finally {
      await browser.close();
      await site.stop();
      await tracker.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  360_000,
);
