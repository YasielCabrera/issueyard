import type { OperationWithContext } from "document-model";
import { describe, expect, it } from "vitest";
import {
  AT,
  BOT,
  LATER,
  signedBy,
} from "../../document-models/shared/testing.js";
import { WorkspaceV1 } from "../../document-models/index.js";
import { operationTime, signedByBot, signerOf } from "./operations.js";
import { WorkspaceDirectory } from "./workspaces.js";

const { actions, reducer, utils } = WorkspaceV1;

const DESKTOP = { address: BOT, appKey: "did:key:desktop", url: null };
const CLOUD = {
  address: "0xc10dd00000000000000000000000000000000001",
  appKey: "did:key:cloud",
  url: "https://home.test",
};
const rosters = {
  owners: "r-o",
  admins: "r-a",
  members: "r-m",
  guests: "r-g",
  bots: "r-b",
};
const HANDOVER = "2026-12-03T10:00:00.000Z";

/** A workspace the desktop founded, then handed to the cloud at HANDOVER. */
function handedOver() {
  const founded = reducer(
    utils.createDocument(),
    actions.initWorkspace({
      name: "Acme",
      slug: "acme",
      switchboard: DESKTOP,
      rosters,
      settings: { autoWatch: true },
      at: AT,
    }),
  );
  return reducer(
    founded,
    actions.setSwitchboard({ switchboard: CLOUD, at: HANDOVER }),
  );
}

const signedAt = (appKey: string, at: string) =>
  ({
    operation: {
      timestampUtcMs: String(Date.parse(at)),
      action: signedBy({ type: "ASSIGN_NUMBER", input: {} }, BOT, appKey),
    },
    context: {},
  }) as unknown as OperationWithContext;

describe("the bot after SET_SWITCHBOARD", () => {
  const botsOf = async () => {
    const document = handedOver();
    const directory = new WorkspaceDirectory(async () => ({
      header: { id: "ws", documentType: "ticket-landia/workspace" },
      state: { global: document.state.global },
    }));
    return (await directory.botKeys("ws"))!;
  };

  // AC 03-9
  it("keeps the previous key's operations before replacedAt as the bot's, and refuses its bot-only operations after it as forged", async () => {
    const keys = await botsOf();
    expect(keys.current).toBe(CLOUD.appKey);
    expect(keys.former).toEqual([
      expect.objectContaining({ appKey: DESKTOP.appKey, replacedAt: HANDOVER }),
    ]);

    const derive = (appKey: string, at: string) => {
      const entry = signedAt(appKey, at);
      return signedByBot(signerOf(entry), keys, operationTime(entry));
    };
    expect(derive(DESKTOP.appKey, LATER)).toBe(true);
    expect(derive(DESKTOP.appKey, "2026-12-03T09:59:59.999Z")).toBe(true);
    expect(derive(DESKTOP.appKey, HANDOVER)).toBe(false);
    expect(derive(DESKTOP.appKey, "2026-12-04T10:00:00.000Z")).toBe(false);
    expect(derive(CLOUD.appKey, "2026-12-04T10:00:00.000Z")).toBe(true);
    expect(derive("did:key:stranger", LATER)).toBe(false);
  });
});
