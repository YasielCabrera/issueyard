import { describe, expect, it } from "vitest";
import {
  rosterMembers,
  syncWorkspace,
  type OwnedWorkspace,
  type PermissionTables,
  type RosterOperation,
} from "./roster-sync.js";

const BOT_KEY = "did:key:bot";
const BOT = "0x00000000000000000000000000000000000000b0";
const OWNER = "0x00000000000000000000000000000000000000a1";
const MEMBER = "0x00000000000000000000000000000000000000a2";
const STRANGER = "0x00000000000000000000000000000000000000a3";
const OPERATOR = "0x00000000000000000000000000000000000000ff";

const workspace: OwnedWorkspace = {
  workspaceId: "w1",
  driveId: "drive-1",
  rosters: {
    owners: "owners",
    admins: "admins",
    members: "members",
    guests: "guests",
    bots: "bots",
  },
  bot: { current: BOT_KEY, former: [] },
  botAddresses: [BOT],
};

function op(
  type: "ADD_MEMBER" | "REMOVE_MEMBER",
  address: string,
  signer: { address: string; key: string } = { address: BOT, key: BOT_KEY },
  extra: Partial<RosterOperation> = {},
): RosterOperation {
  return {
    action: {
      type,
      input: { address },
      context: {
        signer: { user: { address: signer.address }, app: { key: signer.key } },
      },
    },
    timestampUtcMs: "2026-12-02T10:00:00.000Z",
    ...extra,
  };
}

function tables(initial: { address: string; grantedBy: string }[] = []) {
  const rows = new Map(
    initial.map((row) => [
      row.address,
      { permission: "WRITE" as const, grantedBy: row.grantedBy },
    ]),
  );
  const fake: PermissionTables = {
    getDocumentPermissions: () =>
      Promise.resolve(
        [...rows].map(([userAddress, row]) => ({
          documentId: "drive-1",
          userAddress,
          permission: row.permission,
          grantedBy: row.grantedBy,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      ),
    grantPermission: (_d, address, permission, grantedBy) => {
      rows.set(address, { permission: permission as "WRITE", grantedBy });
      return Promise.resolve({} as never);
    },
    revokePermission: (_d, address) => {
      rows.delete(address);
      return Promise.resolve();
    },
  };
  return { fake, admitted: () => [...rows.keys()].sort() };
}

describe("roster sync", () => {
  it("folds only the operations the bot signed and the reducer applied", () => {
    const members = rosterMembers(
      [
        op("ADD_MEMBER", MEMBER),
        op("ADD_MEMBER", STRANGER, { address: MEMBER, key: "did:key:member" }),
        op("ADD_MEMBER", STRANGER, { address: BOT, key: "did:key:other-app" }),
        op("ADD_MEMBER", STRANGER, undefined, { deniedReason: "denied" }),
        op("ADD_MEMBER", STRANGER, undefined, { error: "Boom" }),
      ],
      workspace.bot,
    );
    expect([...members]).toEqual([MEMBER]);
  });

  // AC 04-4
  it("admits a second member the bot adds, and nobody a member's roster operation names", async () => {
    const operations: Record<string, RosterOperation[]> = {
      owners: [op("ADD_MEMBER", OWNER)],
      bots: [op("ADD_MEMBER", BOT)],
      members: [
        op("ADD_MEMBER", MEMBER),
        op("ADD_MEMBER", STRANGER, { address: MEMBER, key: "did:key:member" }),
      ],
    };
    const { fake, admitted } = tables([
      { address: OPERATOR, grantedBy: OPERATOR },
    ]);
    const deps = {
      tables: fake,
      operations: (id: string) => Promise.resolve(operations[id] ?? []),
    };
    expect(await syncWorkspace(deps, workspace)).toEqual({
      granted: [OWNER, MEMBER, BOT],
      revoked: [],
    });
    expect(admitted()).toEqual([OWNER, MEMBER, BOT, OPERATOR].sort());

    // Removing the member drops the row the bot made, not the operator's.
    operations.members.push(op("REMOVE_MEMBER", MEMBER));
    expect(await syncWorkspace(deps, workspace)).toEqual({
      granted: [],
      revoked: [MEMBER],
    });
    expect(admitted()).toEqual([OWNER, BOT, OPERATOR].sort());
  });
});
