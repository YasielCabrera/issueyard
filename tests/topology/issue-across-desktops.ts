// What the topology test does once the world stands: a workspace on the
// hosted Switchboard that both desktops replicate through `attachReplica`,
// and an issue that goes from desktop A's Connect, through its own
// Switchboard and the owner, to desktop B's own index.
import { expect } from "vitest";
import {
  appKeyOf,
  attach,
  callIndex,
  connect,
  hostedWorkspace,
  rowsAt,
  issueWriter,
} from "./replica-steps.ts";
import { eventually, type World } from "./world.ts";

export async function issueAcrossDesktops(world: World) {
  const { a, b } = world.desktops;
  const alice = a.owner;

  for (const desktop of [a, b]) {
    expect((await appKeyOf(desktop)).length).toBeGreaterThan(0);
  }
  const hostedInfo = await world.hosted<{ serverInfo: { appKey: string } }>(
    alice,
    "{ serverInfo { appKey } }",
  );
  expect(hostedInfo.data?.serverInfo.appKey).toBe(world.hostedBotKey);

  const hosted = await hostedWorkspace(world, "topology", ["TP"]);
  await attach(a, world.homeUrl, hosted.driveId);
  await attach(b, world.homeUrl, hosted.driveId);

  const desktopA = await connect(
    world,
    "desktop-a-connect",
    `${a.url}/graphql`,
    hosted.driveId,
  );
  try {
    const write = await issueWriter(desktopA, hosted);
    const title = `Made on desktop A ${Date.now().toString(36)}`;
    const issueId = await write(title);

    const find = (url: string) => async () =>
      (await rowsAt(url, alice, hosted.workspaceId)).find(
        (row) => row.title === title,
      );
    await eventually("the issue in desktop A's own index", find(a.url));
    const listed = await eventually(
      "the issue in the hosted index",
      find(world.homeUrl),
      120_000,
    );
    const onDesktopB = await eventually(
      "the issue in desktop B's own index",
      find(b.url),
      120_000,
    );
    expect(onDesktopB.id).toBe(issueId);
    expect(listed.id).toBe(issueId);
    expect(
      (await callIndex(b.url, alice, "{ serverInfo { appKey } }")).errors,
    ).toBeUndefined();
  } finally {
    await desktopA.peer.stop();
  }
}
