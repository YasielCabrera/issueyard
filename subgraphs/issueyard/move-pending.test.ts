import { describe, expect, it } from "vitest";
import { unsynced } from "./move.js";
import type { SubgraphHost } from "./sharing-types.js";

const hostOf = (
  remotes: {
    remoteName: string;
    mailboxDepths: { outbox: number; deadLetter: number };
  }[],
) =>
  ({
    syncManager: { inspectRemotes: async () => remotes },
  }) as unknown as SubgraphHost;

const depths = (outbox: number, deadLetter: number) => ({
  outbox,
  deadLetter,
  inbox: 0,
});

describe("what the move waits for before it freezes", () => {
  // AC 02-11
  it("counts the operations still to send and the failed ones on the workspace's drives only", async () => {
    const host = hostOf([
      { remoteName: "replica:drive-a", mailboxDepths: depths(2, 1) },
      { remoteName: "mover-carry-drive-b", mailboxDepths: depths(0, 3) },
      { remoteName: "replica:other-drive", mailboxDepths: depths(9, 9) },
    ]);
    expect(await unsynced(host, ["drive-a", "drive-b"])).toBe(6);
    expect(await unsynced(host, ["drive-c"])).toBe(0);
  });

  it("is settled when the Switchboard has no remotes", async () => {
    expect(await unsynced(hostOf([]), ["drive-a"])).toBe(0);
    expect(await unsynced({} as SubgraphHost, ["drive-a"])).toBe(0);
  });
});
