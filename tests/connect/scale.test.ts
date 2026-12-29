/** @module-tag slow */
// Opt in explicitly. Keep signing out of the client timings, but inside
// the same elapsed-time budget as the import and the restart checks.
import { closePanel, createIssue } from "./workspace.js";
import type { Server, ServerResponse } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { chromium, type CDPSession, type Page } from "@playwright/test";
import type { IReactorClient } from "@powerhousedao/reactor";
import { expect, it, onTestFinished } from "vitest";
import { ATTACH, DETACH, callIndex } from "../api/replica-support.js";
import { seededDesktop } from "../desktop/seeded-desktop.js";
import { startDesktopStack, type DesktopStack } from "../desktop/stack.js";
import type { TestIdentity } from "../harness/renown/index.js";
import { localTitle, signInToApp } from "./member.js";
import {
  scaleBudget,
  scaleBudgetMs,
  type ScaleBudget,
} from "./scale-budget.js";
import { scalePostgres } from "./scale-postgres.js";
import {
  startTracker,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import {
  checkStandalone,
  addDrive,
  installArchive,
  signInToConnect,
  observe,
  packFixture,
  requireOfflineFiles,
  serveConnect,
} from "./site.js";

const host = process.env.ISSUEYARD_CONNECT_FIXTURE;
const size = process.env.ISSUEYARD_CONNECT_SCALE;
const count = Number(size);
const timeout = size === undefined ? 0 : scaleBudgetMs(count);

// Limit completion of all HTTP response bodies from the test owner together,
// including the SharedWorker's sync requests. A page-level CDP throttle alone
// misses those requests. Count gzip bytes when the server compresses them.
function bandwidth() {
  let available = 0;
  let bytes = 0;
  const bytesPerMs = 50_000_000 / 8 / 1000;
  return {
    get bytes() {
      return bytes;
    },
    install: ({ api }: { api: { httpServer: Server } }) => {
      api.httpServer.prependListener(
        "request",
        (_req, response: ServerResponse) => {
          const end = response.end.bind(response);
          const offset = response.socket?.bytesWritten ?? 0;
          response.end = function (...args: unknown[]) {
            const chunk = args[0];
            const buffered =
              typeof chunk === "string" || Buffer.isBuffer(chunk)
                ? Buffer.byteLength(chunk)
                : 0;
            const size =
              Math.max(0, (response.socket?.bytesWritten ?? offset) - offset) +
              buffered;
            bytes += size;
            const now = performance.now();
            available = Math.max(available, now) + size / bytesPerMs;
            setTimeout(() => {
              Reflect.apply(end, response, args);
            }, available - now);
            return response;
          } as ServerResponse["end"];
        },
      );
    },
  };
}

type SampleRow = {
  projectId: string;
  id: string;
  title: string;
  number: number;
  statusId: string;
};
type SampleDoc = {
  header: { id: string };
  state: { global: Omit<SampleRow, "id"> };
};

// Creation and allocation run in different queues. Verify every document in
// bounded pages, even when the order of number assignment differs from input.
async function numberedRows(
  tracker: Tracker,
  ids: string[],
  projects: string[],
  name: (index: number) => string,
  budget: ScaleBudget,
) {
  const expected: SampleRow[] = [];
  const numbers = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const page = ids.slice(i, i + 100);
    const rows = async () => {
      const docs = (await tracker.switchboard.client.read.getMany(
        page,
      )) as unknown as SampleDoc[];
      return new Map(docs.map((doc) => [doc.header.id, doc.state.global]));
    };
    const docs = await budget.until(
      "owner assignments from row " + (i + 1),
      rows,
      (batch) => page.filter((id) => !batch.get(id)?.number).length,
    );
    for (const [offset, id] of page.entries()) {
      const { title, number, statusId, projectId } = docs.get(id)!;
      const key = projectId + "/" + number;
      if (
        title !== name(i + offset) ||
        !Number.isInteger(number) ||
        number < 1 ||
        number > Math.ceil(ids.length / projects.length) ||
        projectId !== projects[(i + offset) % projects.length] ||
        numbers.has(key) ||
        !statusId
      )
        throw new Error("Invalid or duplicate owner assignment for " + id);
      expected.push({ id, title, number, statusId, projectId });
      numbers.add(key);
    }
    if (expected.length % 500 === 0 || expected.length === ids.length)
      console.log("Verified owner records", expected.length, ids.length);
  }
  return expected;
}

async function verifyCopy(
  page: Page,
  expected: SampleRow[],
  budget: ScaleBudget,
  surface: string,
) {
  for (let i = 0; i < expected.length; i += 100) {
    const group = expected.slice(i, i + 100);
    // On each retry ask only for records still arriving. Recheck the
    // entire page together once it is complete, including every field.
    const missing = (rows: SampleRow[]) =>
      page.evaluate(async (wanted) => {
        const read = (
          window as unknown as {
            ph: {
              reactorClient: {
                read: { getMany(ids: string[]): Promise<SampleDoc[]> };
              };
            };
          }
        ).ph.reactorClient.read;
        const documents = await read.getMany(wanted.map((row) => row.id));
        const byId = new Map(
          documents.map((doc) => [doc.header.id, doc.state.global]),
        );
        return wanted.filter(({ id, title, number, statusId, projectId }) => {
          const doc = byId.get(id);
          if (!doc?.number) return true;
          if (
            doc.title !== title ||
            doc.number !== number ||
            doc.projectId !== projectId ||
            doc.statusId !== statusId
          )
            throw new Error("Unexpected issue content for " + id);
          return false;
        });
      }, rows);
    let pending = group;
    await budget.until(
      surface + " from row " + (i + 1),
      async () => {
        const next = await missing(pending);
        pending =
          next.length === 0 && pending !== group ? await missing(group) : next;
        return pending;
      },
      (rows) => rows.length,
      count > 100 ? 1500 : 500,
    );
    if ((i + group.length) % 500 === 0 || i + group.length === expected.length)
      console.log(
        "Verified browser records",
        surface,
        i + group.length,
        expected.length,
      );
    const verified = i + group.length;
    if (verified < expected.length && verified % 1000 === 0) {
      console.log("Sync progress", {
        surface,
        verified,
        ...(await sample(page)),
      });
    }
  }
}

// window.performance omits the shared worker that owns the offline database.
// Ask Chromium for the worker's JavaScript heap and backing buffers separately.
// These are point-in-time samples, not peak memory or total browser RSS.
async function sampleWorker(cdp: CDPSession, origin: string) {
  const { targetInfos } = await cdp.send("Target.getTargets");
  const workers = targetInfos.filter(
    ({ type, url }) =>
      type === "shared_worker" &&
      new URL(url).origin === origin &&
      new URL(url).pathname.endsWith("/reactor.worker.js"),
  );
  if (workers.length !== 1)
    throw new Error("Expected one Reactor worker on the fixture origin");
  const { sessionId } = await cdp.send("Target.attachToTarget", {
    targetId: workers[0].targetId,
    flatten: false,
  });
  type Usage = { usedSize: number; backingStorageSize: number };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const heap = await new Promise<Usage>((resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error("Worker heap sample timed out")),
        15000,
      );
      cdp.on("Target.receivedMessageFromTarget", (event) => {
        if (event.sessionId !== sessionId) return;
        const reply = JSON.parse(event.message) as {
          id: number;
          result?: Usage;
        };
        if (reply.id !== 1) return;
        if (reply.result) resolve(reply.result);
        else reject(new Error("Worker heap sample unavailable"));
      });
      cdp
        .send("Target.sendMessageToTarget", {
          sessionId,
          message: JSON.stringify({ id: 1, method: "Runtime.getHeapUsage" }),
        })
        .catch(reject);
    });
    return {
      workerHeapBytes: heap.usedSize,
      workerBackingBytes: heap.backingStorageSize,
    };
  } finally {
    clearTimeout(timer);
    await cdp.send("Target.detachFromTarget", { sessionId });
  }
}

async function logSegments(page: Page) {
  // Only count the PG17 worker's one-MiB log files. Do not read or mutate
  // their contents. This fresh fixture signs in with a single account.
  return page.evaluate(async () => {
    const path = "/pglite/reactor";
    if (!(await indexedDB.databases()).some(({ name }) => name === path))
      throw new Error("Expected a persistent Reactor database");
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(path);
      open.onerror = () =>
        reject(
          new Error("Could not open the profile database", {
            cause: open.error,
          }),
        );
      open.onupgradeneeded = () => open.transaction?.abort();
      open.onsuccess = () => resolve(open.result);
    });
    try {
      const prefix = path + "/pg_wal/";
      const range = IDBKeyRange.bound(prefix, prefix + "Z");
      const tx = db.transaction("FILE_DATA", "readonly");
      const names = tx.objectStore("FILE_DATA").getAllKeys(range);
      return await new Promise<number>((resolve, reject) => {
        names.onerror = () =>
          reject(
            new Error("Could not count recovery logs", { cause: names.error }),
          );
        names.onsuccess = () =>
          resolve(
            names.result.filter(
              (key) =>
                typeof key === "string" &&
                /^[A-F0-9]{24}$/.test(key.slice(prefix.length)),
            ).length,
          );
      });
    } finally {
      db.close();
    }
  });
}

async function sample(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { usage, usageBreakdown } = await cdp.send(
      "Storage.getUsageAndQuota",
      {
        origin: new URL(page.url()).origin,
      },
    );
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    return {
      originBytes: usage,
      pageHeapBytes: usedSize,
      ...(await sampleWorker(cdp, new URL(page.url()).origin)),
      recoverySegments: await logSegments(page),
      storageByType: Object.fromEntries(
        usageBreakdown
          .filter((row) => row.usage > 0)
          .map((row) => [row.storageType, row.usage]),
      ),
    };
  } finally {
    await cdp.detach();
  }
}

async function pendingWrite(page: Page, id: string, type: string) {
  return page.evaluate(
    async ({ id, type }) => {
      const { read } = (
        window as unknown as { ph: { reactorClient: IReactorClient } }
      ).ph.reactorClient;
      const [parents, ops] = await Promise.all([
        read.getIncomingRelationshipEdges(id),
        read.getOperations(id, { scopes: ["global"] }),
      ]);
      return {
        parents: parents.results.map((edge) => edge.sourceId),
        actions: ops.results
          .filter(
            (op) => op.action.type === type && !op.error && !op.deniedReason,
          )
          .map((op) => op.action.id),
      };
    },
    { id, type },
  );
}

// Optional desktop run against the same owner fixture and bandwidth limit.
// The browser is just a window on the desktop Switchboard. Close the page
// during catch-up so a passing check also covers a background replica.
async function measureDesktop(
  tmp: string,
  tracker: Tracker,
  workspace: TrackerWorkspace,
  alice: TestIdentity,
  expected: SampleRow[],
  limiter: ReturnType<typeof bandwidth>,
  budget: ScaleBudget,
) {
  const { driveId, workspaceId, slug } = workspace;
  const ownerUrl = tracker.switchboard.url;
  const fixtures = process.env.ISSUEYARD_RELEASE_FIXTURES;
  const start = () =>
    startDesktopStack({
      projectDirectory: fixtures ? resolve(fixtures, "candidate") : undefined,
      dataDir: join(tmp, "desktop"),
      renownUrl: tracker.renown.url,
      switchboardPort: 18987,
      connectPort: 18988,
      readyTimeoutMs: budget.remaining("desktop startup"),
    });
  const browser = await chromium.launchPersistentContext(join(tmp, "window"), {
    channel: "chromium",
    headless: true,
  });
  let stack: DesktopStack | undefined;
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(budget.remaining("desktop startup"));
    stack = await start();
    const local = { url: stack.switchboardUrl };
    const seeded = seededDesktop({
      renown: () => tracker.renown,
      owner: () => alice,
    });
    await seeded.claimAndDelegate(stack);
    const account = await callIndex(
      local,
      alice,
      "mutation {createAccount {address}}",
    );
    expect(account.errors).toBeUndefined();
    const member = await callIndex(
      local,
      alice,
      "mutation($input:MembershipInput!){addMembership(input:$input){memberships{workspaceId}}}",
      { input: { driveId, workspaceId, slug, name: slug, ownerUrl } },
    );
    expect(member.errors).toBeUndefined();
    const q = {
      workspaceId,
      ordering: { field: "MANUAL", direction: "ASC" },
      today: new Date().toISOString().slice(0, 10),
      timeZone: "UTC",
    };
    const indexed = async () => {
      const result = await callIndex<{ issueGroups: { count: number }[] }>(
        local,
        alice,
        "query($q:IssueQuery!){issueGroups(query:$q,firstPerGroup:1){count}}",
        { q },
      );
      expect(result.errors).toBeUndefined();
      return result.data!.issueGroups.reduce((n, x) => n + x.count, 0);
    };
    const verify = async () => {
      const seen = new Map<string, SampleRow>();
      let after: string | undefined;
      for (;;) {
        budget.remaining("desktop comparison");
        const result = await callIndex<{
          listIssues: {
            rows: SampleRow[];
            hasMore: boolean;
            endCursor: string;
          };
        }>(
          local,
          alice,
          "query($q:IssueQuery!,$after:String){listIssues(query:$q,first:100,after:$after){rows{id title number statusId projectId} hasMore endCursor}}",
          { q, after },
        );
        expect(result.errors).toBeUndefined();
        const batch = result.data!.listIssues;
        for (const row of batch.rows) {
          expect(seen.has(row.id)).toBe(false);
          seen.set(row.id, row);
        }
        if (!batch.hasMore) break;
        expect(batch.endCursor).toBeTruthy();
        expect(batch.rows.length).toBeGreaterThan(0);
        after = batch.endCursor;
      }
      expect(seen.size).toBe(expected.length);
      let pending = 0;
      for (const row of expected) {
        const actual = seen.get(row.id);
        if (actual && !actual.number) pending++;
        else expect(actual).toEqual(row);
      }
      return seen.size - pending;
    };
    const started = Date.now(),
      startBytes = limiter.bytes;
    const attached = await callIndex(local, alice, ATTACH, {
      ownerUrl,
      driveId,
    });
    expect(attached.errors).toBeUndefined();
    await signInToApp(page, stack.connectUrl, "alice");
    const first = page.getByText(/^Task \d{5}$/).first();
    await first.waitFor();
    const firstMs = Date.now() - started;
    console.log("Desktop list", firstMs);
    const url = page.url();
    await first.click();
    const field = page.getByLabel("Title", { exact: true }).first();
    await expect
      .poll(() => field.isEditable(), {
        timeout: budget.remaining("desktop editable"),
      })
      .toBe(true);
    const detailMs = Date.now() - started;
    console.log("Desktop editable", detailMs);
    await page.goto("about:blank");
    let previous = 0;
    await budget.until(
      "desktop index",
      async () => {
        const current = await indexed();
        if (
          current >= previous + (count > 500 ? 500 : 100) ||
          current === count
        ) {
          previous = current;
          console.log("Desktop indexed", current, count, Date.now() - started);
        }
        return current;
      },
      (current) => count - current,
      count > 500 ? 2000 : 500,
    );
    // Counts can arrive before the owner's final number assignments.
    await budget.until("desktop assignments", verify, (ready) => count - ready);
    const completeMs = Date.now() - started;
    expect((await callIndex(local, alice, DETACH, { driveId })).data).toEqual({
      detachReplica: true,
    });
    await stack.stop();
    stack = undefined;
    const restarting = Date.now();
    stack = await start();
    await page.goto(url);
    await first.waitFor();
    const restartListMs = Date.now() - restarting;
    expect(await indexed()).toBe(count);
    const verifiedAfterPausedRestart = await verify();
    expect(verifiedAfterPausedRestart).toBe(count);
    const last = expected.at(-1)!;
    await expect
      .poll(() => localTitle(page, last.id), {
        timeout: budget.remaining("desktop restart"),
      })
      .toBe(last.title);
    console.log(
      "Desktop full proof",
      JSON.stringify({
        count,
        firstMs,
        detailMs,
        completeMs,
        restartListMs,
        bytes: limiter.bytes - startBytes,
        verifiedAfterPausedRestart,
      }),
    );
    if (count === 10000) expect(firstMs).toBeLessThanOrEqual(60000);
  } finally {
    try {
      await browser.close();
    } finally {
      await stack?.stop();
    }
  }
}

const desktop = process.env.ISSUEYARD_DESKTOP_SCALE === "1";
it.skipIf(size === undefined)(
  "measures first page, detail, complete local copy and offline reopening",
  async () => {
    const budget = scaleBudget(count);
    if (!desktop && !host)
      throw new Error("Use pnpm verify:connect:scale to prepare Connect");
    if (!desktop) await checkStandalone(resolve(".ph/connect-build/dist"));
    const tmp = mkdtempSync(join(tmpdir(), "issueyard-scale-"));
    let pg: ReturnType<typeof scalePostgres> | undefined;
    onTestFinished(() => {
      try {
        pg?.stop();
      } finally {
        rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
      }
    }, 90_000);
    if (process.env.ISSUEYARD_PG_BIN)
      pg = scalePostgres(process.env.ISSUEYARD_PG_BIN);
    const limiter = bandwidth();
    const tracker = await startTracker({
      ...(pg && { postgres: pg.urls }),
      plugins: {
        "./throughput": {
          name: "fixture-throughput",
          appliesTo: "switchboard",
          hooks: { onHttpMounting: limiter.install },
        },
      },
    });
    try {
      const alice = await tracker.identity("alice");
      tracker.renown.account("alice");
      const info = await tracker.call<{ serverInfo: { appKey: string } }>(
        "{serverInfo {appKey}}",
        {},
        alice,
      );
      const home = {
        homeUrl: tracker.switchboard.url,
        appKey: info.data!.serverInfo.appKey,
      };
      const name = (i: number) => "Task " + String(i).padStart(5, "0");
      const workspace = await tracker.createWorkspace(alice, "scale");
      const project = await tracker.createProject(alice, workspace, "APP");
      const projects = [project];
      if (count === 10000) {
        for (const key of ["WEB", "API", "MOB", "DES", "FIN", "OPS", "QA"]) {
          projects.push(await tracker.createProject(alice, workspace, key));
        }
      }
      // Reproduce the two workspaces used for the navigation budgets. The
      // 2,000-issue project has 1,500 done, and the remaining 500 span the
      // other statuses. Ten thousand issues span eight separate counters.
      const statuses = (
        (await tracker.switchboard.client.read.get(project))
          .state as unknown as {
          global: { statuses: { id: string; name: string }[] };
        }
      ).global.statuses;
      const done = statuses.find((status) => status.name === "Done");
      const other = statuses.filter((status) => status !== done);
      const create = (i: number) => {
        const status =
          count === 2000
            ? i < 1500
              ? done
              : other[i % other.length]
            : undefined;
        // A follow-up action constructed before createIssue would carry
        // an earlier timestamp than INIT_ISSUE and sort ahead of it on replay.
        return tracker.createIssue(
          workspace,
          projects[i % projects.length],
          name(i),
          [],
          status?.id,
        );
      };
      const ids: string[] = [];
      // Seed real signed documents with a small bounded pipeline.
      for (let i = 0; i < count - 1; i += 8) {
        budget.remaining("signing issue " + (i + 1));
        ids.push(
          ...(await Promise.all(
            Array.from({ length: Math.min(8, count - 1 - i) }, (_, offset) =>
              create(i + offset),
            ),
          )),
        );
        if (ids.length % 200 === 0)
          console.log("Prepared signed issues", ids.length, count);
      }
      const last = await create(count - 1);
      ids.push(last);
      console.log("Prepared signed issues", ids.length, count);
      const expected = await numberedRows(tracker, ids, projects, name, budget);
      if (count === 2000) {
        expect(done).toBeDefined();
        expect(
          expected.filter((row) => row.statusId === done!.id),
        ).toHaveLength(1500);
        expect(new Set(expected.map((row) => row.statusId)).size).toBe(
          statuses.length,
        );
      }
      pg?.verify();
      console.log("Verified signed workspace", {
        issues: count,
        projects: projects.length,
      });
      // Run independent profiles against one signed fixture and bandwidth cap.
      async function measure(external: boolean) {
        const surface = external ? "installed" : "standalone";
        const site = await serveConnect({
          site: resolve(external ? host! : ".", ".ph/connect-build/dist"),
          archive: external ? packFixture(join(tmp, "npm")) : undefined,
          renown: tracker.renown.url,
          home,
        });
        const start = (offline = false) =>
          chromium.launchPersistentContext(join(tmp, surface), {
            headless: true,
            channel: "chromium",
            serviceWorkers: "allow",
            ...site.network.profile(offline),
          });
        let browser: Awaited<ReturnType<typeof start>> | undefined;
        let logs: string[] = [];
        const limit = () => budget.remaining(surface);
        try {
          browser = await start();
          let page = await browser.newPage();
          logs = observe(page);
          page.setDefaultTimeout(limit());
          if (external) {
            await installArchive(page, site);
            await signInToConnect(page, "alice");
          } else {
            await tracker.call("mutation {createAccount {address}}", {}, alice);
            await tracker.call(
              "mutation($input:MembershipInput!){addMembership(input:$input){address}}",
              {
                input: {
                  workspaceId: workspace.workspaceId,
                  driveId: workspace.driveId,
                  name: "scale",
                  slug: "scale",
                  ownerUrl: home.homeUrl,
                },
              },
              alice,
            );
            await page.goto(site.origin + "/onboarding");
            await page
              .getByRole("button", { name: "Sign in with Renown" })
              .click();
            await page
              .getByRole("button", { name: "Sign in as alice" })
              .click();
            await page
              .getByLabel("Your name", { exact: false })
              .first()
              .fill("Alice");
          }
          const bytes = limiter.bytes;
          const cold = Date.now();
          const allIssues = page
            .getByText("All issues", { exact: true })
            .first();
          const visibleIssue = page.getByText(/Task \d{5}/).first();
          let openedList = false;
          if (external) {
            await addDrive(
              page,
              site,
              home.homeUrl + "/d/" + workspace.driveId,
            );
            await visibleIssue
              .or(allIssues)
              .first()
              .waitFor({ timeout: limit() });
            if (!(await visibleIssue.isVisible())) {
              await allIssues.click({ timeout: limit() });
              openedList = true;
            }
          } else {
            await page
              .getByRole("button", { name: /Continue/ })
              .first()
              .click();
            // A primary-only preview can appear while onboarding still
            // waits for the local drive. Include it in first-paint time.
            await visibleIssue
              .or(allIssues)
              .first()
              .waitFor({ timeout: limit() });
            if (!(await visibleIssue.isVisible())) {
              await allIssues.click({ timeout: limit() });
              openedList = true;
            }
          }
          await visibleIssue.waitFor({ timeout: limit() });
          const listMs = Date.now() - cold;
          console.log("First page", { surface, count, listMs });
          await page
            .locator("[data-issueyard-preview]")
            .waitFor({ state: "hidden", timeout: limit() });
          if (!openedList) await allIssues.click({ timeout: limit() });
          const first = page
            .locator('[data-slot="shell-content"] main')
            .getByText(/^Task \d{5}$/)
            .first();
          const firstTitle = await first.innerText({ timeout: limit() });
          // Read the address after the workspace has set its own deep link.
          const workspaceUrl = page.url();
          const unvisited =
            firstTitle === name(count - 1) ? name(0) : name(count - 1);
          const { id } = expected.find((row) => row.title === unvisited)!;
          await first.click({ timeout: limit() });
          await page
            .getByLabel("Title", { exact: true })
            .first()
            .waitFor({ timeout: limit() });
          const editableMs = Date.now() - cold;
          console.log("Editable detail", { surface, count, editableMs });
          await verifyCopy(page, expected, budget, surface);
          const completeMs = Date.now() - cold;
          const full = await sample(page);
          console.log("Initial copy", {
            surface,
            count,
            listMs,
            editableMs,
            completeMs,
            sharedOwnerBytesSinceStart: limiter.bytes - bytes,
            ...full,
          });
          // Connect opens an address offline only after an online visit.
          await page.goto(workspaceUrl);
          await requireOfflineFiles(page);
          await browser.close();
          browser = await start(true);
          page = await browser.newPage();
          logs = observe(page);
          const warm = Date.now();
          await page.goto(workspaceUrl);
          await page
            .getByRole("searchbox", { name: "Search issues", exact: true })
            .fill(unvisited, { timeout: limit() });
          await page
            .getByText(unvisited, { exact: true })
            .first()
            .click({ timeout: limit() });
          expect(
            await page
              .getByLabel("Title", { exact: true })
              .first()
              .inputValue({ timeout: limit() }),
          ).toBe(unvisited);
          const openMs = Date.now() - warm;
          const offline = await sample(page);
          console.log("Warm offline detail", {
            surface,
            count,
            openMs,
            ...offline,
          });
          if (count === 10000) {
            // AC 06-29. Collect both surfaces even if one misses a budget.
            expect
              .soft(listMs, surface + " first list")
              .toBeLessThanOrEqual(60_000);
            expect
              .soft(
                Math.max(full.originBytes, offline.originBytes),
                surface +
                  " browser storage, including the shell and offline copy",
              )
              .toBeLessThanOrEqual(500_000_000);
          }
          // A cold list can be readable even if the first offline append
          // blocks the worker while it replays a long drive history.
          const started = Date.now();
          const change = "Offline " + surface + " " + count;
          let edited = id;
          if (external) {
            await closePanel(page);
            await createIssue(page, change);
            edited = new URL(page.url()).searchParams.get("iyIssue")!;
            expect(edited).toBeTruthy();
            expect(ids).not.toContain(edited);
          } else {
            const title = page.getByLabel("Title", { exact: true }).first();
            await title.fill(change);
            await title.press("Enter");
          }
          await expect
            .poll(() => localTitle(page, edited), { timeout: limit() })
            .toBe(change);
          const action = external ? "INIT_ISSUE" : "SET_TITLE";
          const pending = await pendingWrite(page, edited, action);
          expect(pending.parents).toEqual([workspace.driveId]);
          expect(pending.actions).toHaveLength(1);
          const writeMs = Date.now() - started;
          const reopen = page.url();
          await browser.close();
          browser = await start(true);
          page = await browser.newPage();
          logs = observe(page);
          await page.goto(reopen);
          await expect
            .poll(() => localTitle(page, edited), { timeout: limit() })
            .toBe(change);
          expect(await pendingWrite(page, edited, action)).toEqual(pending);
          console.log("Offline write survived restart", {
            surface,
            count,
            writeMs,
          });
        } catch (error) {
          console.error(
            "Scale fixture",
            surface,
            logs.slice(-12),
            await browser
              ?.pages()
              .at(-1)
              ?.locator("body")
              .innerText({ timeout: 2000 })
              .then((s) => s.slice(-900))
              .catch(() => ""),
          );
          throw error;
        } finally {
          try {
            await browser?.close();
          } finally {
            await site.stop();
          }
        }
      }
      if (desktop) {
        await measureDesktop(
          tmp,
          tracker,
          workspace,
          alice,
          expected,
          limiter,
          budget,
        );
      } else {
        // A single failure must not shut down the owner under the other client.
        const settled = await Promise.allSettled([
          measure(true),
          measure(false),
        ]);
        const errors: unknown[] = [];
        for (const result of settled)
          if (result.status === "rejected") errors.push(result.reason);
        if (errors.length)
          throw new AggregateError(errors, "Incomplete scale run");
      }
    } finally {
      await tracker.stop();
    }
    pg?.verifyLocks();
    budget.remaining("final checks");
  },
  timeout + 30_000,
);
