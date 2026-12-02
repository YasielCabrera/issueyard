import { describe, expect, it } from "vitest";
import {
  atLeast,
  filesFromEdges,
  findTicket,
  roleOf,
  ticketKey,
} from "./workspace.js";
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

describe("a drive's files from its relationships", () => {
  it("reads a reactor-drive's types from the edges and a document-drive's from its documents", async () => {
    const asked: string[][] = [];
    const files = await filesFromEdges(
      [
        {
          targetId: "b",
          relationshipType: "drive/child",
          metadata: { kind: "file", documentType: "ticket-landia/workspace" },
        },
        { targetId: "a", relationshipType: "child" },
        { targetId: "c", relationshipType: "watches" },
        { targetId: "d", relationshipType: "child" },
      ],
      async (ids) => {
        asked.push(ids);
        return new Map([["a", "ticket-landia/ticket"]]);
      },
    );
    expect(asked).toEqual([["a", "d"]]);
    expect(files.map((f) => [f.id, f.documentType])).toEqual([
      ["a", "ticket-landia/ticket"],
      ["b", "ticket-landia/workspace"],
    ]);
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

  it("still find the ticket once its number arrives", () => {
    const ops = project({ key: "OPS" });
    const numbered = ticket({ projectId: ops.header.id, number: 1 });
    const key = `OPS-·${numbered.header.id.slice(0, 4)}`;
    expect(findTicket(key, [numbered], [ops])).toBe(numbered);
  });
});
