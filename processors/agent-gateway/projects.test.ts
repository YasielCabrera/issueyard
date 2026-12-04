import { describe, expect, it } from "vitest";
import { mayReadProject } from "./tools.js";

const ALICE = "0x00000000000000000000000000000000000000a1";
const BOB = "0x00000000000000000000000000000000000000b2";
const CAROL = "0x00000000000000000000000000000000000000c3";

const workspace = {
  driveId: "workspace-drive",
  rosters: {
    owners: "owners",
    admins: "admins",
    members: "members",
    guests: "guests",
    bots: "bots",
  },
  projects: [
    {
      id: "entry-1",
      projectId: "secret",
      key: null,
      driveId: "secret-drive",
      restricted: true,
      rosterId: "secret-roster",
      archived: false,
    },
  ],
} as never;

const rosters: Record<string, string[]> = {
  owners: [CAROL],
  admins: [],
  "secret-roster": [ALICE],
};
const members = (id: string) => Promise.resolve(rosters[id] ?? []);

describe("projects an agent sees", () => {
  it("sees a restricted project when its member may read it, as the member would", async () => {
    const open = { id: "open", driveId: "workspace-drive" };
    const secret = { id: "secret", driveId: "secret-drive" };
    expect(await mayReadProject(workspace, BOB, open, members)).toBe(true);
    expect(await mayReadProject(workspace, ALICE, secret, members)).toBe(true);
    expect(await mayReadProject(workspace, CAROL, secret, members)).toBe(true);
    expect(await mayReadProject(workspace, BOB, secret, members)).toBe(false);
    expect(
      await mayReadProject(
        workspace,
        ALICE,
        { id: "secret", driveId: "other-drive" },
        members,
      ),
    ).toBe(false);
  });
});
