/** @module-tag slow */
import {
  allIssues,
  openIssue,
  closePanel,
  startIssue,
  pendingChanges,
} from "./workspace.js";
import { reconnect, requireOfflineFiles } from "./site.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { expect, it } from "vitest";
import { startTracker } from "../harness/tracker/index.js";
import { readOperations } from "../harness/two-reactors/index.js";
import { installAndOpen, observe, packFixture, serveConnect } from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;

// Kill the tab only after the signed drive file exists, while the next RPC
// is in flight. Never mock the local reactor log or the owner.
it.skipIf(!host)(
  "resumes a torn addFile / INIT_ISSUE on the original ID after a cold offline restart",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-interrupt-"));
    const tracker = await startTracker();
    const owner = await tracker.identity("alice");
    tracker.renown.account("alice");
    const ws = await tracker.createWorkspace(owner, "south");
    const project = await tracker.createProject(owner, ws, "APP");
    const info = await tracker.call<{ serverInfo: { appKey: string } }>(
      "{serverInfo {appKey}}",
      {},
      owner,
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
      await requireOfflineFiles(page);
      await allIssues(page);
      const url = page.url();
      await site.network.setOffline(browser, true);
      const field = await startIssue(page, "Interrupted in South");
      await page.evaluate(() => {
        const send = Object.getOwnPropertyDescriptor(
          MessagePort.prototype,
          "postMessage",
        )!.value as typeof MessagePort.prototype.postMessage;
        MessagePort.prototype.postMessage = function (
          this: MessagePort,
          ...args: unknown[]
        ) {
          if (
            args[0] != null &&
            JSON.stringify(args[0]).includes("INIT_ISSUE")
          ) {
            document.body.dataset.interrupted = "yes";
            return;
          }
          Reflect.apply(send, this, args);
        };
      });
      await field.press("Enter");
      await page
        .locator('body[data-interrupted="yes"]')
        .waitFor({ timeout: 12000 });
      const saved = await page.evaluate(() => {
        const key = Object.keys(localStorage).find((k) =>
          k.startsWith("issueyard:creating:v1:"),
        );
        if (!key) return;
        const record = JSON.parse(localStorage.getItem(key)!) as {
          document: { header: { id: string } };
          actions: { id: string }[];
        };
        return {
          key,
          id: record.document.header.id,
          action: record.actions[0].id,
        };
      });
      expect(saved?.id).toBeTruthy();
      const { key, id, action } = saved!;
      await browser.close();
      browser = await start(true);
      page = await browser.newPage();
      logs = observe(page);
      await page.goto(url);
      const resume = page.getByRole("button", {
        name: "Resume Interrupted in South",
      });
      await resume.click({ timeout: 20000 });
      await resume.waitFor({ state: "hidden", timeout: 12000 });
      await openIssue(page, "Interrupted in South");
      expect(new URL(page.url()).searchParams.get("iyIssue")).toBe(id);
      expect(
        await page.evaluate((k) => localStorage.getItem(k), key),
      ).toBeNull();
      await closePanel(page);
      await page
        .getByRole("button", { name: "New issue", exact: true })
        .first()
        .click();
      const dialog = page.getByRole("dialog", {
        name: "New issue",
        exact: true,
      });
      expect(
        await dialog.getByLabel("Title", { exact: true }).inputValue(),
      ).toBe("");
      await page.keyboard.press("Escape");
      expect(
        await tracker.switchboard.client.read.get(id).catch(() => null),
      ).toBeNull();
      await site.network.setOffline(browser, false);
      await reconnect(page);
      const state = async () =>
        (
          (await tracker.switchboard.client.read.get(id)).state as unknown as {
            global: { number?: number; projectId: string; title: string };
          }
        ).global;
      await expect
        .poll(async () => (await state().catch(() => undefined))?.number, {
          timeout: 60000,
        })
        .toBe(1);
      expect(await state()).toMatchObject({
        title: "Interrupted in South",
        projectId: project,
      });
      expect(
        (await readOperations(tracker.switchboard.client, id)).filter(
          (op) => op.type === "INIT_ISSUE",
        ),
      ).toMatchObject([
        { actionId: action, signerAddress: owner.address.toLowerCase() },
      ]);
      await expect
        .poll(() => pendingChanges(page), { timeout: 16000 })
        .toEqual([]);
    } catch (error) {
      console.error(
        "resumption",
        await page
          .locator("body")
          .innerText()
          .catch(() => ""),
        logs.slice(-8),
      );
      throw error;
    } finally {
      await browser.close();
      await site.stop();
      await tracker.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  220000,
);
