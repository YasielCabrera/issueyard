// Connect's reactor client, as a test reads and drives it: the client
// Connect binds to `window.ph`. On the desktop it is a client of the local
// Switchboard (02 "Read path"), so what it reads is what the Switchboard
// holds, and what it writes goes there.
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
};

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
