// @vitest-environment happy-dom
// The account preferences ordinary navigation writes (03 "Account
// preferences"): an hour of opening tickets and switching projects through
// the hooks the screens use.
import { act, cleanup, renderHook } from "@testing-library/react";
import {
  useRecordRecentTicket,
  useRememberProject,
} from "../../ui/lib/account.js";
import { ALICE } from "./fixture.js";
import { reactor, resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

afterEach(() => {
  cleanup();
  resetReactor();
  vi.useRealTimers();
});

describe("a navigation session", () => {
  // AC 03-8
  it("writes at most 60 operations per churn key in an hour, ending with the latest value", async () => {
    vi.useFakeTimers();
    reactor.accounts = [
      {
        header: { id: "account-1" },
        state: { global: { address: ALICE, preferences: "{}" } },
      },
    ];
    const { result } = renderHook(() => ({
      recent: useRecordRecentTicket("workspace-1"),
      project: useRememberProject("workspace-1"),
    }));
    await act(() => vi.advanceTimersByTimeAsync(10));
    // A ticket and a project every five seconds for an hour: 720 of each.
    for (let step = 0; step < 720; step += 1) {
      act(() => {
        result.current.recent(`ticket-${step}`);
        result.current.project(step % 2 ? "project-a" : "project-b");
      });
      await act(() => vi.advanceTimersByTimeAsync(5000));
    }
    const writes = (key: string) =>
      reactor.writes
        .filter((w) => w.documentId === "account-1")
        .flatMap((w) => w.actions)
        .filter((a) => (a.input as { key: string }).key === key);
    // The busiest hour: from a key's first write, one hour of its writes.
    const inFirstHour = (key: string) => {
      const times = writes(key).map((a) =>
        Date.parse((a.input as { at: string }).at),
      );
      return times.filter((at) => at < times[0] + 3_600_000).length;
    };
    for (const key of ["recentTickets", "lastProject"]) {
      expect(inFirstHour(key)).toBeGreaterThan(30);
      expect(inFirstHour(key)).toBeLessThanOrEqual(60);
    }
    // The minute's pending write carries the latest value of that minute.
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(
      (writes("recentTickets").at(-1)!.input as { itemId: string }).itemId,
    ).toBe("ticket-719");
  });
});
