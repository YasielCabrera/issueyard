import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeIndexApi } from "../screens/testing/fake-index-api.js";
import type { IndexApi } from "./index-api.js";
import {
  MEMBER_NAME_TIMEOUT_MS,
  saveAccountName,
  syncMemberNames,
} from "./member-names.js";
import type { StartContext } from "./start/context.js";

const HOME = "http://127.0.0.1:7879";
const TEAM = "https://team.example.dev";
const MOVED = "https://moved.example.dev";
const membership = (
  workspaceId: string,
  ownerUrl: string,
  leftAt: string | null = null,
) => ({
  id: `m-${workspaceId}`,
  workspaceId,
  driveId: `drive-${workspaceId}`,
  ownerUrl,
  slug: workspaceId,
  name: workspaceId,
  joinedAt: "2026-12-01T00:00:00.000Z",
  leftAt,
});

/** An owner that never answers `setMemberName` until the request is aborted. */
function silentOwner() {
  const api = new FakeIndexApi();
  const aborted: string[] = [];
  const hang: IndexApi["setMemberName"] = (input, options) =>
    new Promise((_, reject) => {
      options?.signal?.addEventListener("abort", () => {
        aborted.push(input.workspaceId);
        reject(options.signal!.reason as Error);
      });
    });
  api.setMemberName = hang;
  return { api, aborted };
}

function world() {
  const home = new FakeIndexApi();
  void home.createAccount();
  const owners = new Map<string, FakeIndexApi>([
    [HOME, home],
    [TEAM, new FakeIndexApi()],
    [MOVED, new FakeIndexApi()],
  ]);
  const apiFor = (url: string): IndexApi => owners.get(new URL(url).origin)!;
  const named = (origin: string) =>
    owners
      .get(origin)!
      .calls.filter((call) => call.method === "setMemberName")
      .map((call) => call.input);
  const start = (): StartContext => ({
    api: home,
    memberships: [],
    devices: [],
    homeUrl: HOME,
    local: undefined,
    localOrigin: undefined,
    apiFor,
  });
  return { home, owners, apiFor, named, start };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("saving the account's name", () => {
  // AC 04-22
  it("returns once the home saved it and sends it to each owner", async () => {
    const { home, apiFor, named } = world();
    const saved = await saveAccountName({
      home,
      displayName: "  Alice Liddell ",
      memberships: [membership("ws-home", HOME), membership("ws-team", TEAM)],
      apiFor,
    });
    expect(saved).toBe("Alice Liddell");
    expect(home.account_?.displayName).toBe("Alice Liddell");
    await vi.waitFor(() => {
      expect(named(HOME)).toEqual([
        { workspaceId: "ws-home", displayName: "Alice Liddell" },
      ]);
      expect(named(TEAM)).toEqual([
        { workspaceId: "ws-team", displayName: "Alice Liddell" },
      ]);
    });
  });

  it("doesn't wait for an owner that doesn't answer, and gives up on it after the timeout", async () => {
    vi.useFakeTimers();
    const { home } = world();
    const silent = silentOwner();
    const saved = await saveAccountName({
      home,
      displayName: "Alice",
      memberships: [membership("ws-team", TEAM)],
      apiFor: () => silent.api,
    });
    expect(saved).toBe("Alice");
    expect(silent.aborted).toEqual([]);
    await vi.advanceTimersByTimeAsync(MEMBER_NAME_TIMEOUT_MS);
    expect(silent.aborted).toEqual(["ws-team"]);
  });

  it("sends nothing to an owner when the home refuses the name", async () => {
    const { home, apiFor, named } = world();
    home.failNext("setAccountName", "DISPLAY_NAME_INVALID");
    await expect(
      saveAccountName({
        home,
        displayName: "x",
        memberships: [membership("ws-team", TEAM)],
        apiFor,
      }),
    ).rejects.toMatchObject({ code: "DISPLAY_NAME_INVALID" });
    expect(named(TEAM)).toEqual([]);
  });
});

describe("syncMemberNames at start", () => {
  // AC 04-22
  it("sends the home's name to every live membership at its current owner", async () => {
    const { home, named, start } = world();
    home.account_ = {
      ...home.account_!,
      displayName: "Alice Liddell",
      memberships: [
        membership("ws-home", HOME),
        membership("ws-moved", MOVED),
        membership("ws-left", TEAM, "2026-12-02T00:00:00.000Z"),
      ],
    };
    await syncMemberNames(start());
    expect(named(HOME)).toEqual([
      { workspaceId: "ws-home", displayName: "Alice Liddell" },
    ]);
    expect(named(MOVED)).toEqual([
      { workspaceId: "ws-moved", displayName: "Alice Liddell" },
    ]);
    expect(named(TEAM)).toEqual([]);
  });

  it("goes on past an owner that fails", async () => {
    const { home, owners, named, start } = world();
    owners.get(TEAM)!.failNext("setMemberName", "NETWORK");
    home.account_ = {
      ...home.account_!,
      displayName: "Alice",
      memberships: [membership("ws-team", TEAM), membership("ws-home", HOME)],
    };
    await expect(syncMemberNames(start())).resolves.toBeUndefined();
    expect(named(HOME)).toHaveLength(1);
  });

  it("does nothing while the account has no name or the home can't be reached", async () => {
    const { home, named, start } = world();
    home.account_ = {
      ...home.account_!,
      memberships: [membership("ws-team", TEAM)],
    };
    await syncMemberNames(start());
    home.failNext("account", "NETWORK");
    await syncMemberNames(start());
    expect(named(TEAM)).toEqual([]);
  });
});
