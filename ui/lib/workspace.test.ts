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
    expect(ticketKey("IY", null, "k3f9abcdef")).toBe("IY-·k3f9");
    expect(ticketKey("IY", 42, "k3f9abcdef")).toBe("IY-42");
  });

  it("finds a ticket by key, former key, provisional key and id", () => {
    const iy = project({ key: "IY" });
    const ops = project({ key: "OPS" });
    const moved = ticket({
      projectId: ops.header.id,
      number: 7,
      formerNumbers: [{ projectId: iy.header.id, number: 42, reason: "MOVED" }],
    });
    const fresh = ticket({ projectId: iy.header.id, number: null });
    const tickets = [moved, fresh];
    const projects = [iy, ops];
    expect(findTicket("ops-7", tickets, projects)).toBe(moved);
    expect(findTicket("IY-42", tickets, projects)).toBe(moved);
    expect(findTicket(moved.header.id, tickets, projects)).toBe(moved);
    expect(
      findTicket(`IY-·${fresh.header.id.slice(0, 4)}`, tickets, projects),
    ).toBe(fresh);
    expect(findTicket("IY-43", tickets, projects)).toBeUndefined();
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
          metadata: { kind: "file", documentType: "issueyard/workspace" },
        },
        { targetId: "a", relationshipType: "child" },
        { targetId: "c", relationshipType: "watches" },
        { targetId: "d", relationshipType: "child" },
      ],
      async (ids) => {
        asked.push(ids);
        return new Map([["a", "issueyard/ticket"]]);
      },
    );
    expect(asked).toEqual([["a", "d"]]);
    expect(files.map((f) => [f.id, f.documentType])).toEqual([
      ["a", "issueyard/ticket"],
      ["b", "issueyard/workspace"],
    ]);
  });
});

describe("provisional keys after a move", () => {
  it("still find the ticket under the old project's key", () => {
    const iy = project({ key: "IY" });
    const ops = project({ key: "OPS" });
    const moved = ticket({ projectId: ops.header.id, number: null });
    const key = `IY-·${moved.header.id.slice(0, 4)}`;
    expect(findTicket(key, [moved], [iy, ops])).toBe(moved);
  });

  it("still find the ticket once its number arrives", () => {
    const ops = project({ key: "OPS" });
    const numbered = ticket({ projectId: ops.header.id, number: 1 });
    const key = `OPS-·${numbered.header.id.slice(0, 4)}`;
    expect(findTicket(key, [numbered], [ops])).toBe(numbered);
  });
});
