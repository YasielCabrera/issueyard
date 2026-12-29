import { describe, expect, it } from "vitest";
import { childrenOfType, documentsOf, linkedIds } from "./drive-graph.js";

type Reader = Parameters<typeof childrenOfType>[0];
const type = "issueyard/workspace";
const workspace = (id: string) => ({ header: { id, documentType: type } });
const child = (targetId: string, relationshipType = "drive/child") => ({
  targetId,
  relationshipType,
});

describe("workspace lookup on large drives", () => {
  const edges = [
    ...Array.from({ length: 1000 }, (_, i) => child("issue-" + i)),
    child("legacy", "child"),
    child("other", "references"),
    child("legacy"),
    child("second"),
  ];
  const outgoing = (
    _id: string,
    _v: unknown,
    _f: unknown,
    { cursor, limit }: { cursor: string; limit: number },
  ) => {
    const offset = Number(cursor);
    return {
      results: edges.slice(offset, offset + limit),
      nextCursor:
        offset + limit < edges.length ? String(offset + limit) : undefined,
    };
  };
  it("checks incoming containment in both formats without loading every issue on a dedicated owner", async () => {
    const read = {
      getOutgoingRelationshipEdges: () => {
        throw new Error("Would load every issue");
      },
      getIncomingRelationshipEdges: (
        id: string,
        _v: unknown,
        _f: unknown,
        { cursor }: { cursor: string },
      ) => {
        if (!cursor)
          return {
            results: [{ sourceId: "owner", relationshipType: "reference" }],
            nextCursor: "next",
          };
        return {
          results: [
            {
              sourceId: id === "not-here" ? "other" : "owner",
              relationshipType: id === "legacy" ? "child" : "drive/child",
            },
          ],
        };
      },
      find: () => ({
        results: ["not-here", "legacy", "second"].map(workspace),
      }),
    } as unknown as Reader;
    expect(await childrenOfType(read, "owner", type)).toEqual([
      workspace("legacy"),
      workspace("second"),
    ]);
  });
  it("checks all containment pages and ignores other drives without reading issue bodies", async () => {
    const read = {
      getOutgoingRelationshipEdges: outgoing,
      find: (
        query: { ids?: string[] },
        _view: unknown,
        { limit }: { limit: number },
      ) => {
        if (limit < 500)
          return { results: [workspace("legacy")], nextCursor: "next" };
        if (query.ids) throw new Error("Loading every issue");
        return {
          results: ["other", "legacy", "second", "not-here"].map(workspace),
        };
      },
    } as unknown as Reader;
    expect(await childrenOfType(read, "owner", type)).toEqual([
      workspace("legacy"),
      workspace("second"),
    ]);
  });
  it("never uses a partial type index to accept a drive with a second organization", async () => {
    const read = {
      getOutgoingRelationshipEdges: outgoing,
      find: ({ ids }: { ids?: string[] }) =>
        ids
          ? {
              results: ids
                .filter((id) => ["legacy", "second"].includes(id))
                .map(workspace),
            }
          : { results: [workspace("legacy")], nextCursor: "more" },
    } as unknown as Reader;
    expect(await childrenOfType(read, "owner", type)).toEqual([
      workspace("legacy"),
      workspace("second"),
    ]);
  });
  it("stops on a repeating cursor even when the preceding page is different", async () => {
    const list = (...args: unknown[]) => {
      const { cursor } = args.at(-1) as { cursor: string };
      return { results: [], nextCursor: cursor === "a" ? "b" : "a" };
    };
    const read = {
      find: list,
      getOutgoingRelationshipEdges: list,
    } as unknown as Reader;
    await expect(linkedIds(read, "id", "outgoing")).rejects.toThrow(
      "listing did not finish",
    );
    await expect(documentsOf(read, { type })).rejects.toThrow(
      "listing did not finish",
    );
  });
});
