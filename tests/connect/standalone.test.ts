/** @module-tag slow */
import { localTitle } from "./member.js";
import { checkOfflineEngines, reconnect, requireOfflineFiles } from "./site.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { chromium } from "@playwright/test";
import type { IReactorClient } from "@powerhousedao/reactor";
import { expect, it } from "vitest";
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import attachmentGuard from "../../hosts/switchboard/plugins/attachment-guard.js";
import { RenownDouble } from "../harness/renown/index.js";
import { startTracker } from "../harness/tracker/index.js";
import { readOperations } from "../harness/two-reactors/index.js";
import { serveConnect, observe } from "./site.js";

it.skipIf(!process.env.ISSUEYARD_CONNECT_FIXTURE)(
  "reopens standalone offline and recovers it on a fresh browser after an owner restart",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-cloud-"));
    // Keep the credential valid beyond the shell's seven-day navigation
    // cache, then exercise the actual credential expiry separately.
    const renown = await RenownDouble.start({ lifetimeDays: 30 });
    const dataDir = mkdtempSync(join(tmp, "owner-"));
    const plugins = {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
    };
    let tracker = await startTracker({ renown, dataDir, plugins });
    const owner = await tracker.identity("alice");
    tracker.renown.account("alice");
    const info = await tracker.call<{ serverInfo: { appKey: string } }>(
      "{serverInfo {appKey}}",
      {},
      owner,
    );
    const home = {
      homeUrl: tracker.switchboard.url,
      appKey: info.data!.serverInfo.appKey,
    };
    await tracker.call("mutation {createAccount {address}}", {}, owner);
    const workspace = await tracker.createWorkspace(owner, "south");
    const projectId = await tracker.createProject(owner, workspace, "APP");
    const issueId = await tracker.createIssue(
      workspace,
      projectId,
      "A hosted issue",
    );
    const result = await tracker.call<{
      createProject: { driveId: string; projectId: string };
    }>(
      'mutation ($workspace:PHID!) {createProject(input:{workspaceId:$workspace,name:"Restricted",key:"SEC",restricted:true}) {driveId projectId}}',
      { workspace: workspace.workspaceId },
      owner,
    );
    expect(result.errors).toEqual([]);
    const restricted = result.data!.createProject;
    expect(restricted.driveId).not.toBe(workspace.driveId);
    const privateIssue = await tracker.createIssue(
      { ...workspace, driveId: restricted.driveId },
      restricted.projectId,
      "A restricted issue",
    );
    const site = await serveConnect({
      site: resolve(".ph/connect-build/dist"),
      renown: tracker.renown.url,
      home,
    });
    const start = (offline = false, profile = "profile") =>
      chromium.launchPersistentContext(join(tmp, profile), {
        headless: true,
        channel: "chromium",
        serviceWorkers: "allow",
        ...site.network.profile(offline),
      });
    let browser = await start();
    let page = await browser.newPage();
    let errors = observe(page);
    const composer = () => page.getByPlaceholder("Leave a comment…");
    const localComments = () =>
      page.evaluate(async (id) => {
        const { read } = (
          window as unknown as { ph: { reactorClient: IReactorClient } }
        ).ph.reactorClient;
        const ops = await read.getOperations(id, { scopes: ["global"] });
        return [
          ...new Set(
            ops.results
              .filter(
                (op) =>
                  op.action.type === "ADD_COMMENT" &&
                  !op.error &&
                  !op.deniedReason,
              )
              .map((op) => op.action.id),
          ),
        ];
      }, issueId);
    async function signIn(afterInterruption?: () => void) {
      await page.goto(site.origin + "/onboarding");
      const signInButton = page.getByRole("button", {
        name: "Sign in with Renown",
      });
      await signInButton.waitFor();
      await signInButton.click();
      await page
        .getByRole("button", { name: "Sign in as alice" })
        .click({ timeout: 9000 });
      if (afterInterruption) {
        const retry = page.getByRole("button", { name: "Retry", exact: true });
        await retry.waitFor();
        afterInterruption();
        await retry.click();
      }
      const name = page.getByLabel("Your name", { exact: false }).first();
      await name
        .or(page.getByText("All issues", { exact: true }).first())
        .first()
        .waitFor();
      if (await name.isVisible()) {
        await name.fill("Alice");
        await page
          .getByRole("button", { name: /Continue/ })
          .first()
          .click();
      }
      await page
        .getByText("All issues", { exact: true })
        .first()
        .click({ timeout: 15000 });
    }
    try {
      await signIn();
      await page
        .getByText("A hosted issue", { exact: true })
        .first()
        .waitFor({ timeout: 20000 });
      await expect
        .poll(() => localTitle(page, issueId), { timeout: 45000 })
        .toBe("A hosted issue");
      await expect
        .poll(() => localTitle(page, privateIssue), { timeout: 45000 })
        .toBe("A restricted issue");
      await page
        .getByText("A restricted issue", { exact: true })
        .first()
        .waitFor({ timeout: 30000 });
      const second = await browser.newPage();
      await second.goto(page.url());
      await second
        .getByText("A hosted issue", { exact: true })
        .first()
        .waitFor({ timeout: 20000 });
      await second.close();
      await requireOfflineFiles(page);
      await expect
        .poll(() =>
          page.evaluate(async () => {
            await fetch("/home.json");
            return !!(await caches.match("/home.json"));
          }),
        )
        .toBe(true);
      const path = page.url();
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
      await site.network.setOffline(browser, true);
      await browser.close();
      browser = await start(true);
      page = await browser.newPage();
      errors = observe(page);
      await page.clock.setFixedTime(dayEight);
      await page.goto(path);
      await checkOfflineEngines(page, resolve(".ph/connect-build/dist"));
      expect(
        await page.evaluate(async () => {
          const response = await fetch("/home.json");
          if (!response.ok) throw new Error("Offline home lookup failed");
          const config: unknown = await response.json();
          return config;
        }),
      ).toEqual(home);
      await page
        .getByText("A restricted issue", { exact: true })
        .first()
        .waitFor({ timeout: 30000 });
      await page
        .getByText("A hosted issue", { exact: true })
        .first()
        .waitFor({ timeout: 30000 });
      await browser.close();
      browser = await start(true);
      page = await browser.newPage();
      errors = observe(page);
      await page.clock.setFixedTime(expires + 1000);
      await page.goto(path);
      await page
        .getByText(/Your session expired, and signing in needs a connection/)
        .waitFor({ timeout: 30000 });
      expect(
        await page
          .getByText("A restricted issue", { exact: true })
          .first()
          .isVisible(),
      ).toBe(false);
      // Sign the next edit with an unmodified clock in a fresh offline process.
      await browser.close();
      browser = await start(true);
      page = await browser.newPage();
      errors = observe(page);
      await page.goto(path);
      await page
        .getByText("A hosted issue", { exact: true })
        .first()
        .click({ timeout: 18000 });
      const title = page.getByLabel("Title", { exact: true }).first();
      await title.fill("Offline in standalone");
      await title.press("Enter");
      await expect
        .poll(() => localTitle(page, issueId), { timeout: 30000 })
        .toBe("Offline in standalone");
      const comment = "Added with no connection";
      // A draft and a posted comment are distinct durability boundaries.
      // Restart once with just the draft, then again after the local write.
      await composer().fill(comment);
      await browser.close();
      browser = await start(true);
      page = await browser.newPage();
      errors = observe(page);
      await page.goto(path);
      await page
        .getByText("Offline in standalone", { exact: true })
        .first()
        .click();
      expect(await composer().inputValue()).toBe(comment);
      expect(await localComments()).toEqual([]);
      await page.getByRole("button", { name: "Comment", exact: true }).click();
      const posted = () =>
        page
          .locator("[data-comment]")
          .getByText(comment, { exact: true })
          .waitFor();
      await posted();
      await expect.poll(() => composer().inputValue()).toBe("");
      await expect.poll(localComments).toHaveLength(1);
      const ids = await localComments();
      await browser.close();
      browser = await start(true);
      page = await browser.newPage();
      errors = observe(page);
      await page.goto(path);
      await page
        .getByText("Offline in standalone", { exact: true })
        .first()
        .waitFor({ timeout: 30000 });
      await expect.poll(localComments, { timeout: 30000 }).toEqual(ids);
      expect(
        (await tracker.switchboard.client.read.get(issueId)).state,
      ).toMatchObject({ global: { title: "A hosted issue", comments: [] } });
      await site.network.setOffline(browser, false);
      await reconnect(page);
      await expect
        .poll(
          async () =>
            (await tracker.switchboard.client.read.get(issueId)).state,
          { timeout: 60000 },
        )
        .toMatchObject({
          global: {
            title: "Offline in standalone",
            comments: [{ body: comment }],
          },
        });
      expect(
        (await tracker.switchboard.client.read.get(privateIssue)).state,
      ).toMatchObject({ global: { title: "A restricted issue" } });
      const operations = await readOperations(
        tracker.switchboard.client,
        issueId,
      );
      expect(
        operations.filter((op) => op.type === "ADD_COMMENT"),
      ).toMatchObject([
        { actionId: ids[0], signerAddress: owner.address, error: null },
      ]);

      // Upload through the same authenticated browser route users take.
      // An attachment reference alone wouldn't prove the host got the file.
      const file = {
        name: "owner-notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Notes from the first profile.\n"),
      };
      await page
        .getByText("Offline in standalone", { exact: true })
        .first()
        .click();
      const [uploaded] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === "PUT" &&
            response.url().startsWith(home.homeUrl + "/attachments/"),
          { timeout: 60000 },
        ),
        page
          .getByLabel("Attach file", { exact: true })
          .first()
          .setInputFiles(file),
      ]);
      expect(uploaded.ok()).toBe(true);
      await expect
        .poll(
          async () =>
            (await tracker.switchboard.client.read.get(issueId)).state,
          { timeout: 60000 },
        )
        .toMatchObject({ global: { attachments: [{ name: file.name }] } });

      // Shut down both ends. A different profile has no IndexedDB,
      // service worker, home preferences, session or exported files.
      await browser.close();
      const port = tracker.switchboard.port;
      const history = async () =>
        (
          await tracker.switchboard.client.read.getOperations(issueId, {
            scopes: ["global"],
          })
        ).results;
      const before = await history();
      const identity = async () => {
        const account = await tracker.call(
          "{account {address documentId driveId memberships {id workspaceId driveId leftAt}}}",
          {},
          owner,
        );
        expect(account.errors).toEqual([]);
        expect(account.data?.account).toMatchObject({
          address: owner.address,
          memberships: [
            {
              workspaceId: workspace.workspaceId,
              driveId: workspace.driveId,
              leftAt: null,
            },
          ],
        });
        return account.data!.account;
      };
      const original = await identity();
      await tracker.stop();
      tracker = await startTracker({ renown, dataDir, port, plugins });
      expect(tracker.switchboard.identity.appKey).toBe(home.appKey);
      expect(tracker.switchboard.url).toBe(home.homeUrl);
      browser = await start(false, "another-device");
      page = await browser.newPage();
      errors = observe(page);
      // A failed lookup on a new device must never be taken as permission to
      // create an account or organization. Recover through the normal UI.
      let unavailable = true;
      let interrupted = 0;
      let creates = 0;
      await page.route(home.homeUrl + "/graphql/issueyard", async (route) => {
        const body = route.request().postData() ?? "";
        if (/\b(createAccount|createWorkspace)\b/.test(body)) creates++;
        if (!unavailable || !body.includes("query Account "))
          return route.continue();
        interrupted++;
        await route.fulfill({
          status: 503,
          headers: { "Access-Control-Allow-Origin": site.origin },
          json: {},
        });
      });
      await signIn(() => {
        expect(interrupted).toBeGreaterThan(0);
        unavailable = false;
      });
      expect(await identity()).toEqual(original);
      for (const [id, expected] of [
        [issueId, "Offline in standalone"],
        [privateIssue, "A restricted issue"],
      ]) {
        await expect
          .poll(() => localTitle(page, id), { timeout: 60000 })
          .toBe(expected);
        await page
          .getByText(expected, { exact: true })
          .first()
          .waitFor({ timeout: 30000 });
      }
      expect(await history()).toEqual(before);
      await page
        .getByText("Offline in standalone", { exact: true })
        .first()
        .click();
      await posted();
      expect(await composer().inputValue()).toBe("");
      expect(await localComments()).toEqual(ids);
      await page
        .getByRole("button", { name: "Actions for " + file.name })
        .click();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("menuitem", { name: "Download", exact: true }).click(),
      ]);
      expect(download.suggestedFilename()).toBe(file.name);
      expect(readFileSync(await download.path())).toEqual(file.buffer);
      expect(await history()).toEqual(before);
      expect(creates).toBe(0);
      // A real removal takes precedence over every offline fallback.
      await requireOfflineFiles(page);
      site.unavailable.add("/home.json");
      const homeStatus = () =>
        page.evaluate(async () => (await fetch("/home.json")).status);
      expect(await homeStatus()).toBe(404);
    } catch (error) {
      console.error(
        "cloud fixture",
        new URL(page.url()).pathname,
        await page
          .locator("body")
          .innerText()
          .catch(() => ""),
        errors.slice(-20),
      );
      throw error;
    } finally {
      await browser.close();
      await site.stop();
      await tracker.stop();
      await renown.stop();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  360_000,
);
