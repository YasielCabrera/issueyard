import { act } from "@testing-library/react";
import { type Mock, vi } from "vitest";
import type { DesktopUpdates, UpdateView } from "../../lib/desktop-update.js";

export const IDLE: UpdateView = {
  enabled: true,
  product: "Issueyard",
  current: "1.0.2",
  state: "idle",
};

export const AVAILABLE: UpdateView = {
  ...IDLE,
  state: "available",
  version: "1.0.3",
  notes: null,
};

type FakeBridge = DesktopUpdates & {
  state: Mock<DesktopUpdates["state"]>;
  check: Mock<DesktopUpdates["check"]>;
  install: Mock<DesktopUpdates["install"]>;
  takeOver: Mock<DesktopUpdates["takeOver"]>;
};

/** The shell's update bridge, with `push` standing in for the shell's word. */
export function fakeDesktopUpdates(
  initial: UpdateView = IDLE,
  check: () => Promise<UpdateView> = () => Promise.resolve(initial),
): { bridge: FakeBridge; push: (next: UpdateView) => void } {
  let view = initial;
  const listeners = new Set<(view: UpdateView) => void>();
  const bridge = {
    state: vi.fn(() => Promise.resolve(view)),
    check: vi.fn(check),
    install: vi.fn(() => Promise.resolve()),
    subscribe: (listener: (view: UpdateView) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    takeOver: vi.fn(),
  } satisfies FakeBridge;
  return {
    bridge,
    push(next: UpdateView) {
      view = next;
      act(() => {
        for (const listener of listeners) listener(next);
      });
    },
  };
}
