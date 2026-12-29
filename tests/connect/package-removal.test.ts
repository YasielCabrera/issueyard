/** @module-tag slow */
import {
  allIssues,
  openIssue,
  issueTitle,
  pendingChanges,
} from "./workspace.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { expect, it } from "vitest";
import { startTracker } from "../harness/tracker/index.js";
import { readOperations } from "../harness/two-reactors/index.js";
import { localTitle, signInToApp } from "./member.js";
import {
  installAndOpen,
  installArchive,
  observe,
  packFixture,
  requireOfflineFiles,
  serveConnect,
} from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;

it.skipIf(!host)(
  "keeps the owner and standalone usable when the editor is removed and recovers a queued change on reinstall",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-uninstall-"));
    const tracker = await startTracker();
    tracker.renown.account("alice");
    const alice = await tracker.identity("alice");
    const ws = await tracker.createWorkspace(alice, "south");
    // Naming an account during fresh-browser onboarding would deliberately
    // change the workspace profile. Finish that before capturing its history.
    const named = await tracker.call(
      `mutation ($id: PHID!) {
        setAccountName(displayName: "Alice") { displayName }
        setMemberName(workspaceId: $id, displayName: "Alice")
      }`,
      { id: ws.workspaceId },
      alice,
    );
    expect(named.errors).toEqual([]);
    const project = await tracker.createProject(alice, ws, "APP");
    const initial = "Saved on the owner";
    const change = "Saved in Connect before uninstall";
    const id = await tracker.createIssue(ws, project, initial);
    const { client, url, identity } = tracker.switchboard;
    const common = {
      renown: tracker.renown.url,
      home: { homeUrl: url, appKey: identity.appKey },
    };
    const site = await serveConnect({
      ...common,
      site: resolve(host!, ".ph/connect-build/dist"),
      archive: packFixture(join(tmp, "npm")),
    });
    const cloud = await serveConnect({
      ...common,
      site: resolve(".ph/connect-build/dist"),
    });
    const open = (profile: string) =>
      chromium.launchPersistentContext(join(tmp, profile), {
        headless: true,
        channel: "chromium",
        serviceWorkers: "allow",
        ...site.network.profile(false),
      });
    let browser = await open("connect");
    let page = await browser.newPage();
    const logs = [observe(page)];
    const primary = () =>
      Promise.all(
        [ws.workspaceId, ws.driveId].map(async (key) => {
          const { header, state } = await client.read.get(key);
          return { header, state, history: await readOperations(client, key) };
        }),
      );
    try {
      await installAndOpen(page, site, "alice", url + "/d/" + ws.driveId);
      await allIssues(page);
      await openIssue(page, initial);
      await requireOfflineFiles(page);
      const link = page.url();
      const history = await readOperations(client, id);
      const before = await primary();
      await site.network.setOffline(browser, true);
      await page.getByLabel("Title", { exact: true }).fill(change);
      await issueTitle(page).press("Enter");
      await page
        .getByText(/changes? not synced yet/)
        .first()
        .waitFor();
      await expect.poll(() => localTitle(page, id)).toBe(change);
      site.network.ownerOffline = true;
      await site.network.setOffline(browser, false);
      await page.goto(site.origin + "/settings/package-manager");
      await page.getByRole("tab", { name: "Installed (3)" }).click();
      await page
        .getByRole("button", { name: "More actions: issueyard" })
        .click();
      await page.getByRole("menuitem", { name: "Uninstall" }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Uninstall", exact: true })
        .click();
      await page.getByText("Installed (2)").first().waitFor();
      await browser.close();
      expect(await primary()).toEqual(before);

      // The separate browser talks directly to the owner. Its new profile
      // has no access to Connect's pending operation or installed package.
      const standalone = await chromium.launchPersistentContext(
        join(tmp, "cloud"),
        {
          headless: true,
          channel: "chromium",
          serviceWorkers: "allow",
        },
      );
      try {
        const other = await standalone.newPage();
        logs.push(observe(other));
        await signInToApp(other, cloud.origin, "alice");
        await expect
          .poll(() => localTitle(other, id), { timeout: 60000 })
          .toBe(initial);
        await other.getByText(initial, { exact: true }).first().waitFor();
        expect(await primary()).toEqual(before);
        expect(await readOperations(client, id)).toEqual(history);

        browser = await open("connect");
        page = await browser.newPage();
        logs.push(observe(page));
        await page.goto(site.origin + "/settings/package-manager");
        await page.getByText("Installed (2)").first().waitFor();
        await installArchive(page, site);
        await page.goto(link);
        await requireOfflineFiles(page);
        await expect
          .poll(() => localTitle(page, id), { timeout: 60000 })
          .toBe(change);
        expect(await readOperations(client, id)).toEqual(history);
        site.network.ownerOffline = false;
        await expect
          .poll(() => localTitle(other, id), { timeout: 60000 })
          .toBe(change);
        await expect
          .poll(() => pendingChanges(page), { timeout: 60000 })
          .toEqual([]);
        expect(await primary()).toEqual(before);
        const after = await readOperations(client, id);
        expect(after.slice(0, history.length)).toEqual(history);
        expect(after.slice(history.length)).toEqual([
          expect.objectContaining({ error: null }),
        ]);
      } finally {
        await standalone.close();
      }
    } catch (e) {
      console.error(
        "package removal",
        await page
          .locator("body")
          .innerText()
          .catch(() => ""),
        logs.map((log) => log.slice(-6)),
      );
      throw e;
    } finally {
      await browser.close();
      await site.stop();
      await cloud.stop();
      await tracker.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  420_000,
);
