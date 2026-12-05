import { afterEach, describe, expect, it, vi } from "vitest";
import type * as DesktopModule from "./desktop.js";

type Desktop = typeof DesktopModule;

/** A tab of its own: each import gets a fresh module, with its own tab id. */
async function tab(): Promise<Desktop> {
  vi.resetModules();
  return import("./desktop.js");
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

const leaves: (() => void)[] = [];
afterEach(() => {
  for (const leave of leaves.splice(0)) leave();
});

/** Joins once and leaves once, however often the test or its cleanup asks. */
function join(desktop: Desktop) {
  const leave = desktop.joinElection();
  let left = false;
  const once = () => {
    if (left) return;
    left = true;
    leave();
  };
  leaves.push(once);
  return once;
}

describe("the one-tab election", () => {
  // AC 11-16
  it("lets exactly one of two open tabs show a notification, and the other once it leaves", async () => {
    const first = await tab();
    const second = await tab();
    const leaveFirst = join(first);
    const leaveSecond = join(second);
    await settle();
    const leaders = [first, second].filter((desktop) => desktop.isLeader());
    expect(leaders).toHaveLength(1);
    const stays = leaders[0] === first ? second : first;
    const leaving = leaders[0] === first ? leaveFirst : leaveSecond;
    leaving();
    await settle();
    expect(stays.isLeader()).toBe(true);
  });

  it("makes a lone tab the leader", async () => {
    const only = await tab();
    join(only);
    await settle();
    expect(only.isLeader()).toBe(true);
  });
});
