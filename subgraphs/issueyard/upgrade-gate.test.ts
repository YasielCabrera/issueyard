// The owner's upgrade job (15 "Upgrades and version skew") over a store
// double: when it scans, retries, follows rosters and moves, and stops.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  rosterOperated,
  setWorkspaceMoving,
} from "../../processors/shared/index.js";
import {
  filesOf,
  ModelUpgrades,
  type Blocking,
  type UpgradeDeps,
  type UpgradeStore,
} from "./upgrade-gate.js";

const ISSUE = "issueyard/issue";
const WS = "ws-upgrade-job";
const ROSTER = "ws-upgrade-job-members";

const device = (clientVersion: string): Blocking => ({
  label: "Bob's phone",
  deviceKey: "did:key:bob",
  accountAddress: "0xb0b",
  clientVersion,
});

/** A workspace whose issues in `below` wait at v1, with `devices` for its members. */
function world(below: string[], devices: Blocking[] = []) {
  const state = {
    below: new Set(below),
    devices,
    scans: 0,
    upgraded: [] as string[],
    /** Documents whose next upgrade throws, with how many times. */
    failing: new Map<string, number>(),
    onUpgrade: (_id: string) => {},
    onDevices: () => {},
    listFailures: 0,
    lists: 0,
    stores: 0,
    store: (): Promise<UpgradeStore | undefined> => Promise.resolve(store),
  };
  const store: UpgradeStore = {
    scan: () => {
      state.scans += 1;
      return Promise.resolve({
        addresses: ["0xb0b"],
        below: state.below.size
          ? new Map([[ISSUE, [...state.below]]])
          : new Map<string, string[]>(),
      });
    },
    devices: () => {
      const devices = state.devices;
      state.onDevices();
      return Promise.resolve(devices);
    },
    upgrade: (id) => {
      state.onUpgrade(id);
      const left = state.failing.get(id) ?? 0;
      if (left > 0) {
        state.failing.set(id, left - 1);
        return Promise.reject(new Error("transient"));
      }
      state.below.delete(id);
      state.upgraded.push(id);
      return Promise.resolve();
    },
  };
  const lines: string[] = [];
  const job = new ModelUpgrades({
    store: () => {
      state.stores += 1;
      return state.store();
    },
    ownedWorkspaces: () => {
      state.lists += 1;
      if (state.listFailures > 0) {
        state.listFailures -= 1;
        return Promise.reject(new Error("index down"));
      }
      return Promise.resolve([{ workspaceId: WS, rosterIds: [ROSTER] }]);
    },
    info: (line) => lines.push(line),
    warn: (line) => lines.push(line),
    retryMs: { first: 10, max: 40 },
  });
  jobs.push(job);
  return { state, job, lines };
}

const jobs: ModelUpgrades[] = [];
afterEach(() => {
  for (const job of jobs.splice(0)) job.stop();
  setWorkspaceMoving(WS, false);
});

describe("ModelUpgrades", () => {
  it("scans a workspace once per pass for every model, and not again once it is up to date", async () => {
    const { state, job } = world(["d1", "d2"]);
    job.start();
    await vi.waitFor(() => expect(state.upgraded).toEqual(["d1", "d2"]));
    expect(state.scans).toBe(1);

    await job.request();
    await job.deviceReported("1.0.12");
    expect(await job.pending(WS)).toEqual([]);
    expect(state.scans).toBe(1);
  });

  it("scans again after a device registers below the newest release", async () => {
    const { state, job } = world([]);
    job.start();
    await vi.waitFor(() => expect(state.scans).toBe(1));
    await job.request();
    expect(state.scans).toBe(1);

    state.devices = [device("1.0.11")];
    await job.deviceReported("1.0.11");
    expect(state.scans).toBe(2);
  });

  it("scans again when an older device registers while a scan is running", async () => {
    const { state, job } = world([]);
    state.onDevices = () => {
      state.onDevices = () => {};
      state.devices = [device("1.0.11")];
      void job.deviceReported("1.0.11");
    };
    job.start();
    await vi.waitFor(() => expect(state.scans).toBe(2));
  });

  it("stops before the next document once the workspace is moving, and finishes after the move ends", async () => {
    const { state, job, lines } = world(["d1", "d2", "d3"]);
    state.onUpgrade = (id) => {
      if (id === "d1") setWorkspaceMoving(WS, true);
    };
    job.start();
    await vi.waitFor(() =>
      expect(lines).toContain(
        `Model upgrade of workspace ${WS} stopped: the workspace is moving.`,
      ),
    );
    expect(state.upgraded).toEqual(["d1"]);

    state.onUpgrade = () => {};
    setWorkspaceMoving(WS, false);
    await vi.waitFor(() => expect(state.upgraded).toEqual(["d1", "d2", "d3"]));
  });

  it("forces nothing while the workspace is moving", async () => {
    const { state, job } = world(["d1"], [device("1.0.11")]);
    job.start();
    await vi.waitFor(() => expect(state.scans).toBe(1));
    setWorkspaceMoving(WS, true);
    expect(await job.force(WS, ISSUE)).toEqual({
      upgraded: [],
      failed: [],
      interrupted: true,
    });
    expect(state.upgraded).toEqual([]);
  });

  it("retries a document that failed on a backoff, and counts it in pending until it upgrades", async () => {
    const { state, job } = world(["d1", "d2"]);
    state.failing.set("d2", Infinity);
    job.start();
    await vi.waitFor(() => expect(state.upgraded).toEqual(["d1"]));
    // Retried on the backoff while it fails.
    await vi.waitFor(() => expect(state.scans).toBeGreaterThanOrEqual(3));
    expect(await job.pending(WS)).toEqual([
      {
        documentType: ISSUE,
        toVersion: 2,
        release: "1.0.12",
        documents: 1,
        failed: 1,
        blockingDevices: [],
      },
    ]);

    state.failing.delete("d2");
    await vi.waitFor(() => expect(state.upgraded).toEqual(["d1", "d2"]));
    expect(await job.pending(WS)).toEqual([]);
  });

  it("retries when it can't list the workspaces", async () => {
    const { state, job } = world(["d1"]);
    state.listFailures = 2;
    job.start();
    await vi.waitFor(() => expect(state.upgraded).toEqual(["d1"]));
    expect(state.lists).toBe(3);
  });

  it("waits for a lagging device without retrying, and runs once a roster change removes its member", async () => {
    const { state, job } = world(["d1"], [device("1.0.11")]);
    job.start();
    await vi.waitFor(() => expect(state.scans).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(state.scans).toBe(1);
    expect(await job.pending(WS)).toMatchObject([
      { documents: 1, failed: 0, blockingDevices: [device("1.0.11")] },
    ]);

    state.devices = [];
    rosterOperated(ROSTER);
    await vi.waitFor(() => expect(state.upgraded).toEqual(["d1"]));
  });

  it("scans an up-to-date workspace again after a roster change, which may bring a lagging member", async () => {
    const { state, job } = world([]);
    job.start();
    await vi.waitFor(() => expect(state.scans).toBe(1));
    await job.request();
    expect(state.scans).toBe(1);

    state.below.add("d9");
    rosterOperated(ROSTER);
    await vi.waitFor(() => expect(state.upgraded).toEqual(["d9"]));
  });

  it("stops the start poll: a later start runs one chain, and a stopped job does nothing", async () => {
    const { state, job } = world(["d1"]);
    const waits: ((store: UpgradeStore | undefined) => void)[] = [];
    const real = state.store;
    state.store = () =>
      new Promise<UpgradeStore | undefined>((resolve) => waits.push(resolve));
    job.start();
    await vi.waitFor(() => expect(waits).toHaveLength(1));
    job.stop();
    job.start();
    await vi.waitFor(() => expect(waits).toHaveLength(2));

    state.store = real;
    waits[0](await real());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(state.lists).toBe(0);
    waits[1](await real());
    await vi.waitFor(() => expect(state.upgraded).toEqual(["d1"]));
    expect(state.lists).toBe(1);

    job.stop();
    state.below.add("d2");
    await job.request();
    await job.rosterChanged(ROSTER);
    expect(state.lists).toBe(1);
  });

  it("stops an upgrade in flight before its next document", async () => {
    const { state, job, lines } = world(["d1", "d2"]);
    state.onUpgrade = () => job.stop();
    job.start();
    await vi.waitFor(() =>
      expect(lines).toContain(
        `Model upgrade of workspace ${WS} failed: Error: the upgrade job stopped.`,
      ),
    );
    expect(state.upgraded).toEqual(["d1"]);
  });
});

describe("filesOf", () => {
  const reads = (failure: Error) =>
    ({
      botRead: {
        drives: { listNodes: () => Promise.reject(failure) },
        getOutgoingRelationshipEdges: () =>
          Promise.resolve({ results: [{ targetId: "issue-1" }] }),
      },
    }) as unknown as Pick<UpgradeDeps, "botRead">;

  it("reads the child links on a reactor with no drive-node projection", async () => {
    const failure = new TypeError("allNodes is not iterable");
    expect(await filesOf(reads(failure), "drive-1")).toEqual(["issue-1"]);
  });

  it("fails on any other listing error, so the workspace isn't taken as up to date", async () => {
    await expect(
      filesOf(reads(new Error("connection lost")), "drive-1"),
    ).rejects.toThrow("connection lost");
  });
});
