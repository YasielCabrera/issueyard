import { expect, it } from "vitest";
import { checkGraph, type Graph } from "./desktop-inventory.ts";
const north = { workspaceId: "north", driveId: "one" };
const south = { workspaceId: "south", driveId: "two" };
function graph(): Graph {
  return {
    roots: ["north", "south"],
    drives: ["one", "two", "restricted", "other"],
    relations: [north, south],
    index: [north, south],
    memberships: [
      { ...north, inactive: false },
      { ...south, inactive: false },
      { workspaceId: "hosted", driveId: "not-here", inactive: false },
      { workspaceId: "left", driveId: "one", inactive: true },
    ],
  };
}

it("distinguishes remote-only memberships, repeated edges and previous memberships", () => {
  const source = graph();
  source.relations.push({ ...north });
  expect(checkGraph(source)).toMatchObject({
    workspaces: 2,
    drives: 4,
    inactive: 1,
    active: 3,
    needsReview: false,
    unattached: [{ workspaceId: "hosted", driveId: "not-here" }],
  });
});

it("reports both organizations on a shared root and disagreement with the index separately", () => {
  const source = graph();
  source.relations[1] = { ...south, driveId: "one" };
  const report = checkGraph(source);
  expect(report.needsReview).toBe(true);
  expect(report.conflicts.map((row) => row.workspaceId)).toEqual([
    "north",
    "south",
  ]);
  expect(report.disagreements.map((row) => row.workspaceId)).toEqual(["south"]);
  expect(report.wrongIndex).toEqual([south]);
});

it("never selects the first parent or interprets a missing projection as deletion", () => {
  const source = graph();
  source.relations.push({ ...south, driveId: "other" });
  source.index.shift();
  expect(checkGraph(source)).toMatchObject({
    conflicts: [{ workspaceId: "south", driveIds: ["other", "two"] }],
    missingIndex: ["north"],
    needsReview: true,
  });
});
