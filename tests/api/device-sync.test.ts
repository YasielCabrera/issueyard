/** @module-tag slow */
// A signed-out device and the owners it syncs with (04 "Devices", 14 §5), and
// the workspace mutations a replica refuses (18 "Errors"). The device is a
// desktop Switchboard whose reactor the replica plugin builds and whose own
// key is delegated to Alice; two hosted owners run the revocation plugin.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Ticket } from "../../document-models/ticket/index.js";
import {
  attachDrive,
  ownerStatusFor,
  post,
  startDevice,
  startOwner,
  type Device,
} from "../harness/device/index.js";
import { testWallet, type TestIdentity } from "../harness/renown/index.js";
import {
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import type { TestSwitchboard } from "../harness/switchboard/index.js";

type Side = {
  tracker: Tracker;
  alice: TestIdentity;
  workspace: TrackerWorkspace;
  projectId: string;
  ticketId: string;
};

let first: Side;
let second: Side;
let device: Device;

const REGISTER = `mutation ($input: DeviceInput!) { registerDevice(input: $input) }`;
const REVOKE = `mutation ($key: String!) { revokeDevice(switchboardKey: $key) }`;

async function startSide(slug: string, key: string): Promise<Side> {
  const tracker = await startOwner();
  const alice = await tracker.identity("alice");
  const workspace = await tracker.createWorkspace(alice, slug);
  const projectId = await tracker.createProject(alice, workspace, key);
  const ticketId = await tracker.createTicket(workspace, projectId, "start");
  return { tracker, alice, workspace, projectId, ticketId };
}

async function titleOf(side: TestSwitchboard, id: string) {
  const document = await side.client.read.get(id).catch(() => null);
  return (document?.state as { global?: { title?: string } } | undefined)
    ?.global?.title;
}

async function rename(side: TestSwitchboard, id: string, title: string) {
  const job = await side.client.write.execute(id, "main", [
    Ticket.actions.setTitle({ title, at: new Date().toISOString() }),
  ]);
  await job.readable;
}

const registerOn = (side: Side) =>
  side.tracker.call(
    REGISTER,
    {
      input: {
        id: "device-1",
        label: "Alice's laptop",
        switchboardKey: device.identity.appKey,
        clientVersion: "1.0.0",
      },
    },
    side.alice,
  );

const revokeOn = (side: Side) =>
  side.tracker.call(REVOKE, { key: device.identity.appKey }, side.alice);

beforeAll(async () => {
  first = await startSide("team-a", "AA");
  second = await startSide("team-b", "BB");
  device = await startDevice(first.tracker.renown);
  // The second owner's Renown knows the device's key too.
  await second.tracker.renown.issue(
    testWallet("alice"),
    device.identity.appKey,
    "switchboard",
  );
  await attachDrive(device, first.tracker, first.workspace.driveId);
  await attachDrive(device, second.tracker, second.workspace.driveId);
  const began = Date.now();
  const both = await until(
    async () => {
      const a = await titleOf(device, first.ticketId);
      const b = await titleOf(device, second.ticketId);
      console.log(`DEBUG ${Math.round((Date.now() - began) / 1000)}s a=${a} b=${b}`);
      return a === "start" && b === "start";
    },
    Boolean,
    400_000,
  );
  expect(both).toBe(true);
  expect((await registerOn(first)).errors).toEqual([]);
  expect((await registerOn(second)).errors).toEqual([]);
}, 600_000);

afterAll(async () => {
  await device?.stop().catch(() => undefined);
  await Promise.all([first?.tracker.stop(), second?.tracker.stop()]);
}, 120_000);

describe("workspace mutations on a replica", () => {
  const CREATE_PROJECT = `mutation ($id: PHID!) { createProject(input: { workspaceId: $id, key: "ZZ", name: "ZZ" }) { projectId } }`;
  const SET_SLUG = `mutation ($id: PHID!) { setWorkspaceSlug(workspaceId: $id, slug: "elsewhere") }`;
  const DELETE = `mutation ($id: PHID!) { deleteWorkspace(workspaceId: $id, confirmSlug: "team-a") }`;
  const onDevice = (query: string) =>
    post(`${device.url}/graphql/ticket-landia`, device.owner, query, {
      id: first.workspace.workspaceId,
    });

  // AC 18-12
  it.each([
    ["createProject", CREATE_PROJECT],
    ["setWorkspaceSlug", SET_SLUG],
    ["deleteWorkspace", DELETE],
  ])("answers %s with NOT_OWNER and the owner's URL", async (_, query) => {
    const result = await onDevice(query);
    const error = result.body.errors?.[0];
    expect(error?.extensions?.code).toBe("NOT_OWNER");
    expect(error?.extensions?.ownerUrl).toBe(first.tracker.switchboard.url);
  });

  it("answers the same project on the owner itself", async () => {
    const created = await first.tracker.call<{
      createProject: { projectId: string };
    }>(CREATE_PROJECT, { id: first.workspace.workspaceId }, first.alice);
    expect(created.errors).toEqual([]);
  });
});

describe("signing out a device that syncs with two owners", () => {
  // AC 04-12, AC 14-21
  it("stops its push and pull on the owner that heard, and on the other once it hears", async () => {
    // Control: both owners admit the device and it syncs.
    expect(await ownerStatusFor(device, first.tracker)).toBe(200);
    expect(await ownerStatusFor(device, second.tracker)).toBe(200);
    await rename(device, first.ticketId, "pushed before");
    expect(
      await until(
        () => titleOf(first.tracker.switchboard, first.ticketId),
        (title) => title === "pushed before",
        60_000,
      ),
    ).toBe("pushed before");

    // Sign out: the first owner hears, the second is unreachable.
    expect((await revokeOn(first)).errors).toEqual([]);
    expect(await ownerStatusFor(device, first.tracker)).toBe(401);
    expect(await ownerStatusFor(device, second.tracker)).toBe(200);

    await rename(device, first.ticketId, "pushed after");
    await rename(first.tracker.switchboard, first.ticketId, "owner after");
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    expect(await titleOf(first.tracker.switchboard, first.ticketId)).toBe(
      "owner after",
    );
    expect(await titleOf(device, first.ticketId)).not.toBe("owner after");

    // The second owner still syncs the device until the next Connect start
    // replays the sign-out there.
    await rename(device, second.ticketId, "second before");
    expect(
      await until(
        () => titleOf(second.tracker.switchboard, second.ticketId),
        (title) => title === "second before",
        60_000,
      ),
    ).toBe("second before");

    expect((await revokeOn(second)).errors).toEqual([]);
    expect(await ownerStatusFor(device, second.tracker)).toBe(401);
    await rename(device, second.ticketId, "second after");
    await rename(
      second.tracker.switchboard,
      second.ticketId,
      "second owner after",
    );
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    expect(await titleOf(second.tracker.switchboard, second.ticketId)).toBe(
      "second owner after",
    );
    expect(await titleOf(device, second.ticketId)).not.toBe(
      "second owner after",
    );
  }, 300_000);
});
