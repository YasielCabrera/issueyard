import { describe, expect, it } from "vitest";
import { effectiveWatchers, humanOf, watchInputOf } from "./watchers.js";

const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";
const C = "0x00000000000000000000000000000000000000c3";

const input = {
  creator: A,
  assignees: [B],
  commenters: [C],
  mentioned: [],
  watchers: [],
};
const access = (
  over: Partial<Parameters<typeof effectiveWatchers>[1]> = {},
) => ({
  memberAutoWatch: {},
  workspaceAutoWatch: true,
  isEligible: () => true,
  ...over,
});

describe("effectiveWatchers", () => {
  it("lists creator, assignees and commenters with reasons", () => {
    expect(effectiveWatchers(input, access())).toEqual([
      { address: A, reason: "CREATOR" },
      { address: B, reason: "ASSIGNEE" },
      { address: C, reason: "COMMENTED" },
    ]);
  });

  it("lets a member's own setting override the workspace default", () => {
    const off = access({
      workspaceAutoWatch: false,
      memberAutoWatch: { [B]: true },
    });
    expect(effectiveWatchers(input, off)).toEqual([
      { address: B, reason: "ASSIGNEE" },
    ]);
    const never = access({ memberAutoWatch: { [A]: false } });
    expect(effectiveWatchers(input, never).map((w) => w.address)).toEqual([
      B,
      C,
    ]);
  });

  it("makes an explicit unsubscribe stick and an explicit subscribe add", () => {
    const watchers = [
      { address: B, subscribed: false },
      {
        address: "0x00000000000000000000000000000000000000d4",
        subscribed: true,
      },
    ];
    const result = effectiveWatchers({ ...input, watchers }, access());
    expect(result.map((w) => w.reason)).toEqual([
      "CREATOR",
      "COMMENTED",
      "ADDED",
    ]);
  });

  it("keeps only eligible people", () => {
    expect(
      effectiveWatchers(input, access({ isEligible: (a) => a === A })),
    ).toEqual([{ address: A, reason: "CREATOR" }]);
  });
});

describe("watchInputOf", () => {
  it("stands the agent's human in and reads mentions", () => {
    const agents = [{ appKey: "did:key:agent", onBehalfOf: A }];
    const result = watchInputOf(
      {
        description: "hi @bob",
        createdBy: { address: null, appKey: "did:key:agent" },
        assignees: [{ address: B }, {}],
        comments: [
          { author: { address: C, appKey: null }, body: "x" },
          {
            author: { address: A, appKey: null },
            body: "gone",
            deletedAt: "2026-01-01",
          },
        ],
        watchers: [],
      },
      { members: [{ address: B, handle: "bob" }], agents },
    );
    expect(result).toMatchObject({
      creator: A,
      assignees: [B],
      commenters: [C],
      mentioned: [B],
    });
    expect(humanOf({ address: C, appKey: "other" }, agents)).toBe(C);
  });
});
