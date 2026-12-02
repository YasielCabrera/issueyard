// Q23: does the desktop start and accept an edit with Renown unreachable,
// after one online sign-in? Run with `pnpm spike:q23`.
//
// For each value of the Switchboard's auth.offlineCredentials (off, the
// desktop host as it is; on, a throwaway host hosts/q23-probe/ that differs
// in that one key), on the desktop host in CI mode with the Renown double:
//
// 1. Start the stack; a browser signs in as `owner` through the redirect and
//    claims the install. A client peer built as Connect builds its reactor,
//    signed as the same address, attaches the Switchboard's `system` drive
//    and adds a folder (the online edit).
// 2. Stop the stack, take the double offline (the stand-in for no network),
//    start the stack again on the same data dir. A second pair of runs takes
//    the double offline without the restart: started online, then offline.
// 3. Reload the browser page: is the user still signed in, what does the
//    first-run page show? The peer adds a second folder (the offline edit):
//    does the Switchboard accept the token and the operation?
// 4. Bring the double back: does the offline edit sync?
//
// Prints a report and writes it to spikes/q23/last-run.json.
import { chromium, type Page } from "@playwright/test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  buildDesktopStack,
  type DesktopStack,
  freshDataDir,
  projectRoot,
  startDesktopStack,
} from "../../tests/desktop/stack.ts";
import { RenownDouble } from "../../tests/harness/renown/index.ts";
import {
  startClientPeer,
  type ClientPeer,
} from "../../tests/harness/two-reactors/index.ts";

const ports = {
  switchboardPort: Number(
    process.env.TICKET_LANDIA_TEST_SWITCHBOARD_PORT ?? 17_879,
  ),
  connectPort: Number(process.env.TICKET_LANDIA_TEST_CONNECT_PORT ?? 16_879),
};
const probeDir = path.join(projectRoot, "hosts", "q23-probe");

function writeProbeHost() {
  mkdirSync(probeDir, { recursive: true });
  writeFileSync(
    path.join(probeDir, "host.js"),
    `// @ts-check
// Throwaway host written by spikes/q23/run.ts: the desktop host with
// auth.offlineCredentials on in its Switchboard member.
import desktop from "../desktop/host.js";

const member = desktop.children["desktop-switchboard"];
const switchboard = member.config.switchboard;
export default {
  ...desktop,
  name: "q23-probe",
  children: {
    ...desktop.children,
    "desktop-switchboard": {
      ...member,
      config: {
        switchboard: {
          ...switchboard,
          auth: { ...switchboard.auth, offlineCredentials: true },
        },
      },
    },
  },
};
`,
  );
}

async function until<T>(
  read: () => Promise<T> | T,
  done: (value: T) => boolean,
  timeoutMs: number,
): Promise<{ value: T; ms: number; done: boolean }> {
  const start = Date.now();
  let value = await read();
  while (!done(value) && Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    value = await read();
  }
  return { value, ms: Date.now() - start, done: done(value) };
}

const pageState = (page: Page) =>
  page.evaluate(() => ({
    user:
      (window as { ph?: { renown?: { user?: { address?: string } } } }).ph
        ?.renown?.user?.address ?? null,
    text: document.body.innerText.replaceAll(/\s+/g, " ").trim().slice(0, 160),
  }));

async function reactorGraphql(
  stack: DesktopStack,
  token: string,
  query: string,
) {
  const response = await fetch(`${stack.switchboardUrl}/graphql/r`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query }),
  });
  return { status: response.status, text: await response.text() };
}

/** Waits until the Switchboard holds the drive the peer created and pushed. */
async function switchboardHolds(
  stack: DesktopStack,
  token: string,
  id: string,
) {
  return until(
    () =>
      reactorGraphql(
        stack,
        token,
        `{ document(idOrSlug: "${id}") { document { id } } }`,
      ),
    (read) => read.text.includes(id),
    30_000,
  );
}

async function edit(peer: ClientPeer, driveId: string, name: string) {
  const sync = () => String(peer.syncManager.getSyncStatus(driveId) ?? "none");
  const started = Date.now();
  let error: string | undefined;
  try {
    await peer.client.write.drives.addFolder(driveId, name);
  } catch (e) {
    error = String(e);
  }
  const settled = await until(
    sync,
    (s) => s === "SYNCED" || s === "ERROR",
    20_000,
  );
  return {
    folder: name,
    writeError: error ?? null,
    syncStatus: settled.value,
    afterMs: Date.now() - started,
  };
}

/** The peer's dead letters for its remotes: why an operation didn't sync. */
function deadLetters(peer: ClientPeer) {
  return peer.syncManager.list().flatMap((remote) =>
    (
      remote.channel as unknown as {
        deadLetter: { items: { error?: { message?: string } }[] };
      }
    ).deadLetter.items.map((item) =>
      String(item.error?.message ?? JSON.stringify(item)).slice(0, 200),
    ),
  );
}

const refusals = (log: string) =>
  log
    .split("\n")
    .filter((line) =>
      /Signature refused|SIGNER_UNAUTHORIZED|401|Renown|credential|error|fail|warn/i.test(
        line,
      ),
    )
    .map((line) => line.replace(/^\[[\d:.]+\] /, "").slice(0, 220))
    .slice(-8);

async function variant(offlineCredentials: boolean, restart: boolean) {
  const renown = await RenownDouble.start();
  renown.account("owner");
  const owner = await renown.identity("owner");
  const dataDir = freshDataDir(
    `q23-${offlineCredentials ? "on" : "off"}-${restart ? "restart" : "running"}`,
  );
  const host = offlineCredentials ? "q23-probe" : "desktop";
  const start = () =>
    startDesktopStack({ ...ports, host, dataDir, renownUrl: renown.url });
  const browser = await chromium.launch({ channel: "chromium" });
  const context = await browser.newContext();
  const page = await context.newPage();
  let stack = await start();
  let peer: ClientPeer | undefined;
  const report: Record<string, unknown> = { offlineCredentials, restart, host };
  try {
    // 1. Online: sign in, claim, edit.
    await page.goto(`${stack.connectUrl}/onboarding`);
    await page.getByRole("button", { name: "Sign in with Renown" }).click();
    await page.getByRole("button", { name: "Sign in as owner" }).click();
    // The first run also delegates the Switchboard's key (15 "Desktop
    // bootstrap", step 8): approve it as the owner on the double's console.
    const done = page.getByText("No workspace yet");
    const approve = page.getByRole("link", { name: "Approve on Renown" });
    await done.or(approve).waitFor({ timeout: 60_000 });
    if (await approve.isVisible()) {
      await renown.approveConsole(
        (await approve.getAttribute("href")) ?? "",
        "owner",
      );
    }
    await done.waitFor({ timeout: 60_000 });
    // The peer creates the drive, as M1's Connect would create a workspace
    // drive, and pushes it. Base-reducer 2: the desktop Switchboard
    // advertises base-reducers 1 and 2, and the peer holds a base-reducer 3
    // document back from it (see the README).
    peer = await startClientPeer({
      name: "connect",
      identity: owner,
      renown,
      switchboard: { graphqlUrl: `${stack.switchboardUrl}/graphql` },
      documentModels: [],
      featureFlags: { undoV3: false } as object,
    });
    const drive = await peer.client.write.drives.create({
      global: { name: "q23" },
      slug: "q23",
    });
    await drive.readable;
    const driveId = drive.documentId;
    await peer.attachDrive(driveId);
    report.switchboardHoldsDrive = (
      await switchboardHolds(stack, await owner.bearerToken(), driveId)
    ).done;
    report.online = await edit(peer, driveId, "online");

    // 2. Restart with Renown unreachable.
    if (restart) {
      await stack.stop();
      await renown.goOffline();
      const restartAt = Date.now();
      stack = await start();
      report.startedOfflineMs = Date.now() - restartAt;
    } else {
      await renown.goOffline();
    }

    // 3. Offline: Connect, a token, an edit.
    await page.reload();
    await until(
      () => pageState(page),
      (s) => /No workspace yet|Sign in|connection|couldn't/.test(s.text),
      60_000,
    );
    report.connectOffline = await pageState(page);
    const graphql = await fetch(`${stack.switchboardUrl}/graphql`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await owner.bearerToken()}`,
      },
      body: JSON.stringify({ query: "{ __typename }" }),
    });
    report.tokenOffline = graphql.status;
    const before = stack.log().length;
    report.offline = await edit(peer, driveId, "offline");
    report.offlineLog = refusals(stack.log().slice(before));

    report.offlineDeadLetters = deadLetters(peer);
    report.offlineEditOnSwitchboardWhileOffline = (
      await reactorGraphql(
        stack,
        await owner.bearerToken(),
        `{ document(idOrSlug: "${driveId}") { document { state } } }`,
      )
    ).text.includes('"offline"');

    // 4. Back online: pull as Connect's polling would, for up to a minute.
    await renown.goOnline();
    const token = await owner.bearerToken();
    const reached = await until(
      async () => {
        for (const remote of peer!.syncManager.list()) {
          peer!.syncManager.triggerPull(remote.meta.name);
        }
        return (
          await reactorGraphql(
            stack,
            token,
            `{ document(idOrSlug: "${driveId}") { document { state } } }`,
          )
        ).text.includes('"offline"');
      },
      (done) => done,
      60_000,
    );
    report.afterReconnect = {
      offlineEditReachedSwitchboard: reached.done,
      afterMs: reached.ms,
      syncStatus: peer.syncManager.getSyncStatus(driveId) ?? "none",
      deadLetters: deadLetters(peer),
      log: refusals(stack.log().slice(before)),
    };
    const read = await reactorGraphql(
      stack,
      await owner.bearerToken(),
      `{ document(idOrSlug: "${driveId}") { document { state } } }`,
    );
    report.switchboardHasFolders = {
      status: read.status,
      online: read.text.includes('"online"'),
      offline: read.text.includes('"offline"'),
    };
  } finally {
    await peer?.stop();
    await browser.close();
    await stack.stop();
    await renown.stop();
    rmSync(dataDir, { recursive: true, force: true });
  }
  return report;
}

buildDesktopStack();
writeProbeHost();
const results = [];
try {
  for (const restart of [true, false]) {
    for (const offlineCredentials of [false, true]) {
      results.push(await variant(offlineCredentials, restart));
    }
  }
} finally {
  rmSync(probeDir, { recursive: true, force: true });
}
const out = {
  ranAt: new Date().toISOString(),
  powerhouse: "6.3.0-dev.17",
  results,
};
writeFileSync(
  path.join(projectRoot, "spikes", "q23", "last-run.json"),
  `${JSON.stringify(out, null, 2)}\n`,
);
console.log(JSON.stringify(out, null, 2));
