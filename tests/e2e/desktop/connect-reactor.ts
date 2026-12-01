// Connect's own reactor, as a test reads and drives it: the client Connect
// binds to `window.ph`, its sync manager, and the console of the
// SharedWorker that runs it. Connect logs a refused signature there, not on
// the page.
import type { Page } from "@playwright/test";

import type { Signer } from "../../desktop/switchboard-client.js";

export type { Signer };

/** The `window.ph` fields these helpers use. */
type PageReactor = {
  renown: { did: string };
  reactorClient: {
    read: {
      get(id: string): Promise<{
        header: { protocolVersions?: Record<string, number> };
        state: { global: { name: string; nodes: { name: string }[] } };
      }>;
      getOperations(
        id: string,
        view: object,
        filter: undefined,
        paging: object,
      ): Promise<{
        results: {
          action: {
            context?: {
              signer?: { user?: { address?: string }; app?: { key?: string } };
            };
          };
        }[];
      }>;
    };
    write: {
      drives: {
        create(input: object): Promise<{
          documentId: string;
          readable: Promise<unknown>;
        }>;
        addFolder(driveId: string, name: string): Promise<unknown>;
      };
    };
  };
  reactorClientModule: {
    reactorModule: {
      syncModule: {
        syncManager: {
          add(
            name: string,
            collectionId: { key: string },
            channel: object,
          ): Promise<unknown>;
        };
      };
    };
  };
};

/**
 * Adds a remote for drive `driveId` on the Switchboard at `switchboardUrl`,
 * as `addRemoteDrive` in `@powerhousedao/reactor-browser` does: the page's
 * sync manager reads only the collection id's `key`.
 */
export async function attachDrive(
  page: Page,
  switchboardUrl: string,
  driveId: string,
) {
  await page.evaluate(
    async ({ driveId, url }) => {
      const ph = (window as unknown as { ph: PageReactor }).ph;
      await ph.reactorClientModule.reactorModule.syncModule.syncManager.add(
        crypto.randomUUID(),
        { key: `drive.main.${driveId}` },
        { type: "gql", parameters: { url } },
      );
    },
    { driveId, url: `${switchboardUrl}/graphql/r` },
  );
}

export type ConnectDrive = {
  name: string;
  folders: string[];
  baseReducer: number | undefined;
  signers: Signer[];
};

/** The drive as Connect's reactor holds it, or null when it doesn't. */
export function driveInConnect(
  page: Page,
  driveId: string,
): Promise<ConnectDrive | null> {
  return page.evaluate(async (id) => {
    const { reactorClient } = (window as unknown as { ph: PageReactor }).ph;
    try {
      const drive = await reactorClient.read.get(id);
      const page = await reactorClient.read.getOperations(
        id,
        { scopes: ["document", "global"] },
        undefined,
        { cursor: "", limit: 50 },
      );
      return {
        name: drive.state.global.name,
        folders: drive.state.global.nodes.map((node) => node.name),
        baseReducer: drive.header.protocolVersions?.["base-reducer"],
        signers: page.results.map(({ action }) => ({
          address: action.context?.signer?.user?.address ?? "",
          key: action.context?.signer?.app?.key ?? "",
        })),
      };
    } catch {
      return null;
    }
  }, driveId);
}

/** Creates a drive in Connect, signed as the signed-in user, and returns its id. */
export function createDriveInConnect(page: Page, name: string) {
  return page.evaluate(async (name) => {
    const { reactorClient } = (window as unknown as { ph: PageReactor }).ph;
    const drive = await reactorClient.write.drives.create({
      global: { name },
    });
    await drive.readable;
    return drive.documentId;
  }, name);
}

export function addFolderInConnect(page: Page, driveId: string, name: string) {
  return page.evaluate(
    async ({ driveId, name }) => {
      const { reactorClient } = (window as unknown as { ph: PageReactor }).ph;
      await reactorClient.write.drives.addFolder(driveId, name);
    },
    { driveId, name },
  );
}

/** Connect's app key, the `did:key` it signs with. */
export function connectKey(page: Page) {
  return page.evaluate(
    () => (window as unknown as { ph: PageReactor }).ph.renown.did,
  );
}

/**
 * Collects the console of the SharedWorker that runs Connect's reactor,
 * from now on, through the browser's DevTools protocol (Chromium only).
 */
export async function workerConsole(page: Page) {
  const browser = page.context().browser();
  if (!browser) throw new Error("no browser");
  const cdp = await browser.newBrowserCDPSession();
  const { targetInfos } = (await cdp.send("Target.getTargets")) as {
    targetInfos: { targetId: string; type: string; url: string }[];
  };
  const worker = targetInfos.find(
    (target) =>
      target.type === "shared_worker" && target.url.includes("reactor"),
  );
  if (!worker) throw new Error("Connect's reactor worker isn't running");
  const lines: string[] = [];
  cdp.on("Target.receivedMessageFromTarget", (event) => {
    const message = JSON.parse(event.message) as {
      method?: string;
      params?: { args?: { value?: unknown; description?: string }[] };
    };
    if (message.method !== "Runtime.consoleAPICalled") return;
    lines.push(
      (message.params?.args ?? [])
        .map((arg) => arg.description ?? String(arg.value))
        .join(" "),
    );
  });
  // Non-flat sessions, so the browser session relays the worker's events.
  const { sessionId } = await cdp.send("Target.attachToTarget", {
    targetId: worker.targetId,
    flatten: false,
  });
  await cdp.send("Target.sendMessageToTarget", {
    sessionId,
    message: JSON.stringify({ id: 1, method: "Runtime.enable" }),
  });
  return {
    lines,
    /** The worker's "Signature refused" lines for one document. */
    refusals: (documentId: string) =>
      lines.filter(
        (line) =>
          line.includes("Signature refused") && line.includes(documentId),
      ),
    detach: () => cdp.detach(),
  };
}
