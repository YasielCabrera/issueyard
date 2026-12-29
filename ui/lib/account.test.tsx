// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ADDRESS = "0xa11ce00000000000000000000000000000000001";

const accountWith = (preferences: object) => ({
  results: [
    {
      header: { id: "account-1" },
      state: {
        global: {
          address: ADDRESS,
          memberships: [],
          preferences: JSON.stringify(preferences),
        },
      },
    },
  ],
});

const mocks = vi.hoisted(() => {
  const find = vi.fn<() => Promise<unknown>>();
  const execute = vi.fn(() => Promise.resolve({ written: Promise.resolve() }));
  const listeners: (() => void)[] = [];
  return {
    find,
    execute,
    listeners,
    client: {
      find,
      write: { execute },
      subscribe: (_search: unknown, listener: () => void) => {
        listeners.push(listener);
        return () => undefined;
      },
    },
  };
});

vi.mock("@powerhousedao/reactor-browser", async (original) => ({
  ...(await original<object>()),
  useUser: () => ({ address: ADDRESS }),
}));
vi.mock("./reactor.js", () => ({ useReactorClient: () => mocks.client }));

import {
  resetAccountSession,
  useAccount,
  useSetPreference,
} from "./account.js";

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  mocks.find.mockReset();
  mocks.execute.mockClear();
  mocks.listeners.length = 0;
});
afterEach(() => {
  cleanup();
  resetAccountSession();
  vi.useRealTimers();
});

describe("the account after a failed read", () => {
  it("reads again until the Switchboard answers, and then writes preferences", async () => {
    mocks.find
      .mockRejectedValueOnce(new Error("timed out"))
      .mockRejectedValueOnce(new Error("timed out"))
      .mockResolvedValue(accountWith({ "issue.openMode": "page" }));
    const { result } = renderHook(() => ({
      account: useAccount(),
      write: useSetPreference(),
    }));
    await tick();
    expect(result.current.account.status).toBe("loading");

    await tick(60_000);
    expect(result.current.account).toMatchObject({
      status: "ready",
      preferences: { "issue.openMode": "page" },
    });
    expect(mocks.find).toHaveBeenCalledTimes(3);

    await act(() =>
      result.current.write({ key: "issue.openMode", value: "panel" }),
    );
    expect(mocks.execute).toHaveBeenCalledOnce();
  });

  it("reads later pages and refuses two matching account documents", async () => {
    const next = vi.fn().mockResolvedValue(accountWith({}));
    mocks.find.mockResolvedValueOnce({ results: [], next });
    const { result } = renderHook(() => useAccount());
    await tick();
    expect(result.current.status).toBe("ready");
    const other = accountWith({}).results[0];
    other.header.id = "another";
    mocks.find.mockResolvedValue({ results: [other], next });
    act(() => mocks.listeners[0]());
    await tick();
    expect(result.current.status).toBe("loading");
    expect(next).toHaveBeenCalledTimes(2);
  });

  it("keeps the account it has when a later read fails, and catches up", async () => {
    mocks.find.mockResolvedValueOnce(accountWith({ "issue.openMode": "page" }));
    const { result } = renderHook(() => useAccount());
    await tick();
    expect(result.current.status).toBe("ready");

    mocks.find
      .mockRejectedValueOnce(new Error("timed out"))
      .mockResolvedValue(accountWith({ "issue.openMode": "panel" }));
    act(() => mocks.listeners[0]());
    await tick();
    expect(result.current).toMatchObject({
      status: "ready",
      preferences: { "issue.openMode": "page" },
    });

    await tick(60_000);
    expect(result.current).toMatchObject({
      preferences: { "issue.openMode": "panel" },
    });
  });

  it("ignores an older read that fails after a newer one answered", async () => {
    let failFirst: (error: Error) => void = () => undefined;
    mocks.find
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          failFirst = reject;
        }),
      )
      .mockResolvedValue(accountWith({ "issue.openMode": "page" }));
    const { result } = renderHook(() => useAccount());
    act(() => mocks.listeners[0]());
    await tick();
    expect(result.current.status).toBe("ready");

    failFirst(new Error("timed out"));
    await tick(60_000);
    expect(result.current.status).toBe("ready");
    expect(mocks.find).toHaveBeenCalledTimes(2);
  });

  it("doesn't read again when the Switchboard answers that there is no account", async () => {
    mocks.find.mockResolvedValue({ results: [] });
    const { result } = renderHook(() => useAccount());
    await tick(60_000);
    expect(result.current.status).toBe("missing");
    expect(mocks.find).toHaveBeenCalledOnce();
  });
});
