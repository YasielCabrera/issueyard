/** @module-tag slow */
import { allIssues } from "./workspace.js";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { chromium, type Page } from "@playwright/test";
import { generateId } from "document-model";
import { expect, it, vi } from "vitest";
import { ATTACH, callIndex } from "../api/replica-support.js";
import { startDesktopStack } from "../desktop/stack.js";
import { seededDesktop } from "../desktop/seeded-desktop.js";
import {
  GitHubDouble,
  installGitHubDouble,
  signedDelivery,
} from "../harness/github/index.js";
import { bindRepository, githubApi } from "../harness/github/binding.js";
import { fixtureDelivery } from "../harness/github/webhooks.js";
import { RenownDouble } from "../harness/renown/index.js";
import { startTracker, type Tracker } from "../harness/tracker/index.js";
import { readOperations } from "../harness/two-reactors/index.js";
import { inviteMember, localTitle, signInToApp } from "./member.js";
import { installAndOpen, observe, packFixture, serveConnect } from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;

// Model a completed issue on a server that was off for a month. Only this
// disposable, stopped projection is aged. The timer, signed document, rule
// and resulting operation use the production clock and implementations.
async function ageStatus(dataDir: string, id: string) {
  const db = await PGlite.create(join(dataDir, ".ph", "read-storage"));
  try {
    const tables = await db.query<{ name: string }>(
      "SELECT format('%I.%I', table_schema, table_name) AS name FROM information_schema.tables WHERE table_name = 'status_history'",
    );
    expect(tables.rows).toHaveLength(1);
    const result = await db.query(
      `UPDATE ${tables.rows[0].name} SET entered_at=NOW()-INTERVAL '35 days'
       WHERE issue_id=$1 AND left_at IS NULL AND category='COMPLETED' RETURNING issue_id`,
      [id],
    );
    expect(result.rows).toEqual([{ issue_id: id }]);
  } finally {
    await db.close();
  }
}

async function seenArchive(page: Page, id: string) {
  return page
    .evaluate(async (id) => {
      const ph = (
        window as unknown as {
          ph: {
            reactorClient: {
              read: {
                get(id: string): Promise<{
                  state: { global: { archivedAt: string | null } };
                }>;
              };
            };
          };
        }
      ).ph;
      return (await ph.reactorClient.read.get(id)).state.global.archivedAt;
    }, id)
    .catch(() => null);
}

const register =
  "mutation ($input:MembershipInput!) { addMembership(input:$input) { address } }";
const before = "Repository issue before delivery";
const after = "Updated while clients were closed";

it.skipIf(!host)(
  "runs a webhook and scheduled archive once on the owner before any clients open",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-jobs-"));
    const dataDir = mkdtempSync(join(tmp, "server-"));
    const keys = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const secret = "synthetic-issueyard-delivery";
    const github = new GitHubDouble();
    github.registerApp("777001", keys.publicKey);
    const repo = github.addRepo({ owner: "acme", name: "api" });
    github.addGitHubIssue(repo, { title: before });
    const installationId = github.addInstallation("acme", [repo]);
    const uninstall = installGitHubDouble(github);
    vi.stubEnv("ISSUEYARD_TOKEN_KEY", Buffer.alloc(32, 5).toString("base64"));
    vi.stubEnv("ISSUEYARD_GITHUB_APP_ID", "777001");
    vi.stubEnv("ISSUEYARD_GITHUB_PRIVATE_KEY", keys.privateKey);
    vi.stubEnv("ISSUEYARD_GITHUB_WEBHOOK_SECRET", secret);
    const renown = await RenownDouble.start();
    renown.account("alice");
    renown.account("bob");
    let live: Tracker | undefined;
    try {
      const seed = await startTracker({ renown, dataDir });
      live = seed;
      const alice = await seed.identity("alice");
      const bob = await seed.identity("bob");
      const ws = await seed.createWorkspace(alice, "closed");
      const project = await seed.createProject(alice, ws, "APP");
      const imported = await seed.createProject(alice, ws, "GH");
      const doc = await seed.switchboard.client.read.get(project);
      const { statuses } = (
        doc.state as unknown as {
          global: { statuses: { id: string; category: string }[] };
        }
      ).global;
      const done = statuses.find((s) => s.category === "COMPLETED")!;
      const closed = await seed.createIssue(
        ws,
        project,
        "Ready to archive",
        [],
        done.id,
      );
      await inviteMember(seed, ws.workspaceId, alice, bob);
      const { url, port, identity } = seed.switchboard;
      const home = { homeUrl: url, appKey: identity.appKey };
      const input = {
        workspaceId: ws.workspaceId,
        driveId: ws.driveId,
        name: ws.slug,
        slug: ws.slug,
        ownerUrl: url,
      };
      async function addToHome(at: string) {
        expect(
          (
            await callIndex(
              { url: at },
              bob,
              "mutation {createAccount {address}}",
            )
          ).errors,
        ).toBeUndefined();
        expect(
          (await callIndex({ url: at }, bob, register, { input })).errors,
        ).toBeUndefined();
      }
      await addToHome(url);
      await seed.stop();
      live = undefined;
      await ageStatus(dataDir, closed);

      const owner = await startTracker({ renown, dataDir, port });
      live = owner;
      expect(owner.switchboard.identity.appKey).toBe(identity.appKey);
      const { client } = owner.switchboard;
      await bindRepository(owner, alice, ws, imported, repo, installationId);
      const lookup = async (title: string) => {
        const { results } = await client.read.find({ type: "issueyard/issue" });
        return results
          .filter(
            (d) =>
              (d.state as unknown as { global: { title: string } }).global
                .title === title,
          )
          .map((d) => d.header.id);
      };
      await expect
        .poll(() => lookup(before), { timeout: 60000 })
        .toHaveLength(1);
      const [id] = await lookup(before);
      const hooks = await githubApi(owner)<{ url: string }[]>(
        "GET",
        "github/webhooks?workspaceId=" + ws.workspaceId,
        alice,
      );
      expect(hooks.status).toBe(200);
      const path = new URL(hooks.body[0].url).pathname;
      const previous = await readOperations(client, id);
      github.editGitHubIssue(repo, 1, { title: after });
      const { event, payload } = fixtureDelivery("issues-edited", {
        repoId: repo.id,
        installationId,
      });
      const delivery = signedDelivery(secret, event, payload, generateId());
      for (let i = 0; i < 2; i++) {
        const result = await fetch(url + path, {
          method: "POST",
          headers: delivery.headers,
          body: delivery.body,
        });
        await result.text();
        expect(result.status).toBe(200);
      }
      await expect.poll(() => lookup(after), { timeout: 60000 }).toEqual([id]);
      const archived = async () =>
        (
          (await client.read.get(closed)).state as unknown as {
            global: { archivedAt: string | null };
          }
        ).global.archivedAt;
      await expect
        .poll(archived, { timeout: 150000, interval: 1000 })
        .toBeTruthy();
      const expectedArchive = await archived();
      const effects = async () => {
        const applied = (await readOperations(client, id))
          .slice(previous.length)
          .filter((op) => op.type === "APPLY_REMOTE");
        const archived = (await readOperations(client, closed)).filter(
          (op) => op.type === "ARCHIVE",
        );
        for (const writes of [applied, archived]) {
          expect(writes).toHaveLength(1);
          expect(writes[0].signerAppKey).toBe(identity.appKey);
          expect(writes[0].error).toBeNull();
        }
        return [...applied, ...archived];
      };
      const original = await effects();

      // The desktop must start without the host's installation credentials.
      vi.unstubAllEnvs();
      for (const surface of ["installed", "standalone", "desktop"]) {
        const browser = await chromium.launchPersistentContext(
          join(tmp, surface),
          { headless: true, channel: "chromium", serviceWorkers: "allow" },
        );
        const page = await browser.newPage();
        const log = observe(page);
        let stop: (() => Promise<void>) | undefined;
        try {
          if (surface === "desktop") {
            const stack = await startDesktopStack({
              dataDir: join(tmp, "device"),
              renownUrl: renown.url,
              switchboardPort: 18965,
              connectPort: 18966,
            });
            stop = async () => {
              await stack.stop();
            };
            await seededDesktop({
              renown: () => renown,
              owner: () => bob,
            }).claimAndDelegate(stack);
            await addToHome(stack.switchboardUrl);
            expect(
              (
                await callIndex({ url: stack.switchboardUrl }, bob, ATTACH, {
                  driveId: ws.driveId,
                  ownerUrl: url,
                })
              ).errors,
            ).toBeUndefined();
            await signInToApp(page, stack.connectUrl, "bob");
          } else {
            const embedded = surface === "installed";
            const site = await serveConnect({
              site: resolve(embedded ? host! : ".", ".ph/connect-build/dist"),
              archive: embedded ? packFixture(join(tmp, "npm")) : undefined,
              renown: renown.url,
              home,
            });
            stop = () => site.stop();
            if (embedded) {
              await installAndOpen(
                page,
                site,
                "bob",
                home.homeUrl + "/d/" + ws.driveId,
              );
              await allIssues(page);
            } else await signInToApp(page, site.origin, "bob");
          }
          await expect
            .poll(() => localTitle(page, id), { timeout: 60000 })
            .toBe(after);
          await expect
            .poll(() => seenArchive(page, closed), { timeout: 60000 })
            .toBe(expectedArchive);
          await page
            .getByText(after, { exact: true })
            .first()
            .waitFor({ timeout: 30000 });
          if (surface === "desktop") {
            // The drive can become visible a moment before the local roster.
            // Once the last event passed, a quiet drive must recover on its
            // own, without a manual Retry, another edit or a second launch.
            let missed = 0;
            await page.route("**/graphql/issueyard", async (route) => {
              const request = route.request();
              if (
                missed ||
                request.method() !== "POST" ||
                !request.postData()?.includes("query IssueGroups")
              )
                return route.continue();
              missed++;
              await route.fulfill({
                json: {
                  errors: [
                    {
                      message: "Workspace still indexing",
                      extensions: { code: "NOT_FOUND", kind: "workspace" },
                    },
                  ],
                },
              });
            });
            await page.reload();
            await expect.poll(() => missed, { timeout: 30000 }).toBe(1);
            await page
              .getByText(after, { exact: true })
              .first()
              .waitFor({ timeout: 30000 });
          }
        } catch (e) {
          console.error(
            "Reopened",
            surface,
            await page
              .locator("body")
              .innerText()
              .catch(() => ""),
            log.slice(-6),
          );
          throw e;
        } finally {
          await browser.close();
          await stop?.();
        }
      }
      expect(await effects()).toEqual(original);
      expect(await lookup(after)).toEqual([id]);
    } finally {
      await live?.stop();
      await renown.stop();
      uninstall();
      vi.unstubAllEnvs();
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  600_000,
);
