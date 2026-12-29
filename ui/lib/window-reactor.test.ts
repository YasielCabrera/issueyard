// @vitest-environment happy-dom
import {
  bindPHStoreToWindow,
  createPHStore,
  setDefaultDrivesUrl,
  setDrives,
} from "@powerhousedao/reactor-browser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeIndexApi } from "../screens/testing/fake-index-api.js";
import { attachOnSwitchboard, untilListed } from "./window-reactor.js";

vi.mock("@powerhousedao/connect-core/runtime", () => ({
  relistAppDrives: vi.fn(() => Promise.resolve()),
}));

const drive = (id: string) => ({ header: { id } }) as never;

beforeEach(() => {
  bindPHStoreToWindow(createPHStore());
  setDefaultDrivesUrl("http://localhost:7879/d/system");
  setDrives([]);
});

describe('a drive in a window that reads through the Switchboard (02 "Read path")', () => {
  it("is waited for until a listing names it", async () => {
    let listings = 0;
    await untilListed("drive-1", {
      relist: () => {
        listings += 1;
        return Promise.resolve();
      },
      listed: () => (listings >= 3 ? [drive("drive-1")] : []),
      pauseMs: 0,
    });
    expect(listings).toBe(3);
  });

  it("fails when it never arrives", async () => {
    await expect(
      untilListed("drive-1", {
        relist: () => Promise.resolve(),
        listed: () => [],
        timeoutMs: 0,
      }),
    ).rejects.toThrow(/didn't reach this computer/);
  });

  it("ignores a different drive and stops when setup is cancelled", async () => {
    const relist = vi.fn(() => Promise.resolve());
    await expect(
      untilListed("selected", {
        relist,
        current: () => relist.mock.calls.length < 2,
        listed: () => [drive("other")],
        pauseMs: 0,
        timeoutMs: 100,
      }),
    ).rejects.toThrow(/account changed/);
    expect(relist).toHaveBeenCalledTimes(2);
  });

  it("owned elsewhere, becomes a replica on the local Switchboard first", async () => {
    const local = new FakeIndexApi();
    setDrives([drive("drive-1")]);
    await attachOnSwitchboard("https://home.test", "drive-1", local);
    expect(local.calls.map((call) => call.method)).toContain("attachReplica");
  });

  it("owned by the local Switchboard, attaches no replica", async () => {
    const local = new FakeIndexApi();
    setDrives([drive("drive-1")]);
    await attachOnSwitchboard("http://127.0.0.1:7879", "drive-1", local);
    expect(local.calls.map((call) => call.method)).not.toContain(
      "attachReplica",
    );
  });
});
