import { describe, expect, it } from "vitest";
import { atLeast, findTicket, roleOf, ticketKey } from "./workspace.js";
import { project, ticket } from "../screens/testing/documents.js";

const ALICE = "0xa11ce00000000000000000000000000000000001";

describe("roles from rosters", () => {
  it("takes the highest roster that holds the address, in any case", () => {
    expect(
      roleOf(ALICE.toUpperCase().replace("0X", "0x"), {
        members: [ALICE],
        admins: [ALICE],
      }),
    ).toBe("admin");
    expect(roleOf(ALICE, { guests: [ALICE] })).toBe("guest");
    expect(roleOf(ALICE, {})).toBeNull();
    expect(roleOf(undefined, { owners: [ALICE] })).toBeNull();
  });

  it("orders owner above admin above member above guest", () => {
    expect(atLeast("owner", "admin")).toBe(true);
    expect(atLeast("member", "admin")).toBe(false);
    expect(atLeast(null, "guest")).toBe(false);
  });
});

describe("ticket keys", () => {
  it("shows the provisional key until the number arrives", () => {
    expect(ticketKey("TL", null, "k3f9abcdef")).toBe("TL-·k3f9");
    expect(ticketKey("TL", 42, "k3f9abcdef")).toBe("TL-42");
  });

  it("finds a ticket by key, former key, provisional key and id", () => {
    const tl = project({ key: "TL" });
    const ops = project({ key: "OPS" });
    const moved = ticket({
      projectId: ops.header.id,
      number: 7,
      formerNumbers: [{ projectId: tl.header.id, number: 42, reason: "MOVED" }],
    });
    const fresh = ticket({ projectId: tl.header.id, number: null });
    const tickets = [moved, fresh];
    const projects = [tl, ops];
    expect(findTicket("ops-7", tickets, projects)).toBe(moved);
    expect(findTicket("TL-42", tickets, projects)).toBe(moved);
    expect(findTicket(moved.header.id, tickets, projects)).toBe(moved);
    expect(
      findTicket(`TL-·${fresh.header.id.slice(0, 4)}`, tickets, projects),
    ).toBe(fresh);
    expect(findTicket("TL-43", tickets, projects)).toBeUndefined();
  });
});

import { rosterFallback } from "./workspace.js";

describe("roles without readable rosters", () => {
  it("make the workspace's first member the owner and the others members", () => {
    const members = [
      { address: ALICE },
      { address: "0xb0b0000000000000000000000000000000000002" },
    ];
    expect(rosterFallback(ALICE, ALICE, members)).toBe("owner");
    expect(rosterFallback(members[1].address, ALICE, members)).toBe("member");
    expect(rosterFallback("0xc0", ALICE, members)).toBeNull();
  });
});

describe("provisional keys after a move", () => {
  it("still find the ticket under the old project's key", () => {
    const tl = project({ key: "TL" });
    const ops = project({ key: "OPS" });
    const moved = ticket({ projectId: ops.header.id, number: null });
    const key = `TL-·${moved.header.id.slice(0, 4)}`;
    expect(findTicket(key, [moved], [tl, ops])).toBe(moved);
  });
});
