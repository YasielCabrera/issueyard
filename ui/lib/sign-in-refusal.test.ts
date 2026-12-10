// @vitest-environment happy-dom
import {
  bindPHStoreToWindow,
  createPHStore,
  setBackendAuth,
  setRenown,
  type PHStore,
} from "@powerhousedao/reactor-browser";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  letFirstRunOwnSignIn,
  resetSignInRefusal,
  useSignInRefused,
} from "./sign-in-refusal.js";

const REFUSAL = {
  requiresAuth: true,
  status: 401,
  backend: "switchboard",
  at: "2026-12-09T00:00:00.000Z",
} as const;

/** A Renown instance that reports `user` changes as the real one does. */
function fakeRenown(user?: { address: string }) {
  const listeners = new Set<(user: unknown) => void>();
  return {
    user,
    on(_event: "user", listener: (user: unknown) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    signIn(address: string) {
      this.user = { address };
      for (const listener of listeners) listener(this.user);
    },
  };
}

let store: PHStore;
let relist: ReturnType<typeof vi.fn<() => Promise<void>>>;

beforeEach(() => {
  resetSignInRefusal();
  store = createPHStore();
  bindPHStoreToWindow(store);
  relist = vi.fn(() => Promise.resolve());
  letFirstRunOwnSignIn(store, relist);
});

describe('a Switchboard\'s refusal before sign-in (02 "Read path")', () => {
  it("is dropped while nobody is signed in, and the drives are listed again once someone is", () => {
    const renown = fakeRenown();
    setRenown(renown as never);
    setBackendAuth(REFUSAL);
    expect(store.backendAuth).toBeUndefined();
    expect(relist).not.toHaveBeenCalled();

    renown.signIn("0xabc");
    expect(relist).toHaveBeenCalledOnce();
    renown.signIn("0xabc");
    expect(relist).toHaveBeenCalledOnce();
  });

  it("is dropped when it comes before Renown, and the drives are listed again when Renown has a user", () => {
    setBackendAuth(REFUSAL);
    expect(store.backendAuth).toBeUndefined();
    setRenown(fakeRenown({ address: "0xabc" }) as never);
    expect(relist).toHaveBeenCalledOnce();
  });

  it("asks a signed-in user to sign in again, and lists the drives again once they have", () => {
    const renown = fakeRenown({ address: "0xabc" });
    setRenown(renown as never);
    const refused = renderHook(() => useSignInRefused());
    expect(refused.result.current).toBe(false);
    relist.mockClear();

    act(() => setBackendAuth(REFUSAL));
    expect(store.backendAuth).toBeUndefined();
    expect(refused.result.current).toBe(true);
    expect(relist).not.toHaveBeenCalled();

    act(() => renown.signIn("0xabc"));
    expect(refused.result.current).toBe(false);
    expect(relist).toHaveBeenCalledOnce();
  });
});
