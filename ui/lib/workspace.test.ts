import { describe, expect, it } from "vitest";
import {
  atLeast,
  filesFromEdges,
  findIssue,
  roleOf,
  issueKey,
} from "./workspace.js";
import { project, issue } from "../screens/testing/documents.js";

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

describe("issue keys", () => {
  it("shows the provisional key until the number arrives", () => {
    expect(issueKey("IY", null, "k3f9abcdef")).toBe("IY-·k3f9");
    expect(issueKey("IY", 42, "k3f9abcdef")).toBe("IY-42");
  });

  it("finds an issue by key, former key, provisional key and id", () => {
    const iy = project({ key: "IY" });
    const ops = project({ key: "OPS" });
    const moved = issue({
      projectId: ops.header.id,
      number: 7,
      formerNumbers: [{ projectId: iy.header.id, number: 42, reason: "MOVED" }],
    });
    const fresh = issue({ projectId: iy.header.id, number: null });
    const issues = [moved, fresh];
    const projects = [iy, ops];
    expect(findIssue("ops-7", issues, projects)).toBe(moved);
    expect(findIssue("IY-42", issues, projects)).toBe(moved);
    expect(findIssue(moved.header.id, issues, projects)).toBe(moved);
    expect(
      findIssue(`IY-·${fresh.header.id.slice(0, 4)}`, issues, projects),
    ).toBe(fresh);
    expect(findIssue("IY-43", issues, projects)).toBeUndefined();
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
        return new Map([["a", "issueyard/issue"]]);
      },
    );
    expect(asked).toEqual([["a", "d"]]);
    expect(files.map((f) => [f.id, f.documentType])).toEqual([
      ["a", "issueyard/issue"],
      ["b", "issueyard/workspace"],
    ]);
  });
});

describe("provisional keys after a move", () => {
  it("still find the issue under the old project's key", () => {
    const iy = project({ key: "IY" });
    const ops = project({ key: "OPS" });
    const moved = issue({ projectId: ops.header.id, number: null });
    const key = `IY-·${moved.header.id.slice(0, 4)}`;
    expect(findIssue(key, [moved], [iy, ops])).toBe(moved);
  });

  it("still find the issue once its number arrives", () => {
    const ops = project({ key: "OPS" });
    const numbered = issue({ projectId: ops.header.id, number: 1 });
    const key = `OPS-·${numbered.header.id.slice(0, 4)}`;
    expect(findIssue(key, [numbered], [ops])).toBe(numbered);
  });
});
