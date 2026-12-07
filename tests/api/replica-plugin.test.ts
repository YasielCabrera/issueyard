/** @module-tag slow */
// The replica plugin opens the reactor store itself, so it owns what the
// Switchboard does for a store it opens: an exclusive lock, and a shutdown that
// drains the API before the reactor and its database close.
import type { HostPlugin } from "@powerhousedao/host-core";
import { afterEach, describe, expect, it } from "vitest";
import {
  startDevice,
  startOwner,
  type Device,
} from "../harness/device/index.js";
import { freshDataDir } from "../harness/switchboard/index.js";
import type { Tracker } from "../harness/tracker/index.js";

let owner: Tracker;
const devices: Device[] = [];

afterEach(async () => {
  for (const device of devices.splice(0)) await device.stop();
  await owner?.stop();
});

type Closable = { shutdown: () => Promise<void> };
type Hooks = {
  transformServerOptions: (
    options: object,
    ctx: object,
  ) => Promise<{ reactor: { reactorModule: Closable } }>;
};
type Api = { dispose: () => Promise<void> };

/** Records when the API and the reactor finish closing, and whether HTTP still answered when the reactor began to. */
function watch(
  events: string[],
  port: () => number,
  captured: { reactorModule?: Closable } = {},
) {
  return (plugin: HostPlugin): HostPlugin => {
    const hooks = plugin.hooks as unknown as Hooks;
    return {
      ...plugin,
      hooks: {
        ...hooks,
        transformServerOptions: async (options: object, ctx: object) => {
          const result = await hooks.transformServerOptions(options, ctx);
          const reactorModule = result.reactor.reactorModule;
          captured.reactorModule = reactorModule;
          const shutdown = reactorModule.shutdown.bind(reactorModule);
          reactorModule.shutdown = async () => {
            if (await answers(port())) events.push("http-up-at-reactor-start");
            await shutdown();
            events.push("reactor-closed");
          };
          return result;
        },
        onReactorReady: (ctx: { api: Api }) => {
          const dispose = ctx.api.dispose.bind(ctx.api);
          ctx.api.dispose = async () => {
            await dispose();
            if (!events.includes("api-closed")) events.push("api-closed");
          };
          return Promise.resolve();
        },
      },
    };
  };
}

const answers = (port: number) =>
  fetch(`http://127.0.0.1:${port}/health`, {
    signal: AbortSignal.timeout(2_000),
  }).then(
    () => true,
    () => false,
  );

describe("the replica plugin's reactor store", () => {
  it("refuses a second Switchboard on a data folder before it touches the store, and lets one in once the first has stopped", async () => {
    owner = await startOwner();
    const dataDir = freshDataDir("device-lock");
    const first = await startDevice(owner.renown, "alice", { dataDir });
    devices.push(first);

    await expect(
      startDevice(owner.renown, "alice", { dataDir }),
    ).rejects.toThrow(/PGlite store .* is in use/);
    expect(await answers(first.port)).toBe(true);

    await first.stop();
    devices.pop();
    const again = await startDevice(owner.renown, "alice", { dataDir });
    devices.push(again);
    expect(await answers(again.port)).toBe(true);
  }, 120_000);

  it("drains the API before the reactor closes when the Switchboard shuts down", async () => {
    owner = await startOwner();
    const events: string[] = [];
    let port = 0;
    const device = await startDevice(owner.renown, "alice", {
      wrap: watch(events, () => port),
    });
    devices.push(device);
    port = device.port;

    await device.stop();

    expect(events.indexOf("api-closed")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("api-closed")).toBeLessThan(
      events.indexOf("reactor-closed"),
    );
    expect(events).not.toContain("http-up-at-reactor-start");
  }, 120_000);

  it("drains the API before the reactor's database closes when a signal shuts only the reactor down", async () => {
    owner = await startOwner();
    const events: string[] = [];
    let port = 0;
    const captured: Parameters<typeof watch>[2] = {};
    const device = await startDevice(owner.renown, "alice", {
      wrap: watch(events, () => port, captured),
    });
    devices.push(device);
    port = device.port;

    await captured.reactorModule!.shutdown();

    expect(events.indexOf("api-closed")).toBeLessThan(
      events.indexOf("reactor-closed"),
    );
    expect(await answers(port)).toBe(false);
  }, 120_000);
});
