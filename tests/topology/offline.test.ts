// A desktop with a replica keeps its lists while the owner can't be reached
// (06 "Empty and loading states", 18 "Endpoint routing"): the lists come from
// the index of the desktop's own Switchboard, which the replica filled.
import { describe, expect, it } from "vitest";
import { topologyEnabled } from "./enabled.ts";
import { REPLICATION_MS } from "./replica-steps.ts";

describe.skipIf(!topologyEnabled)("a desktop offline from its owner", () => {
  // AC 06-25
  it(
    "lists and resolves keys from its local Switchboard while the owner is unreachable",
    { tags: ["slow"], timeout: 900_000 },
    async () => {
      const { topologyWorld, eventually } = await import("./world.ts");
      const steps = await import("./replica-steps.ts");
      const { startGateway } = await import("./replica-gateway.ts");
      const world = await topologyWorld();
      const { a } = world.desktops;
      const alice = a.owner;
      const hosted = await steps.hostedWorkspace(world, "offline-lists");
      const gateway = await startGateway("home.test");
      const owner = await steps.connect(
        world,
        "owner-connect",
        `${world.homeUrl}/graphql`,
        hosted.driveId,
      );
      try {
        const write = await steps.ticketWriter(owner, hosted);
        const titles = ["first", "second", "third"];
        for (const title of titles) await write(title);

        await steps.attach(a, gateway.url, hosted.driveId);
        const held = await eventually(
          "the tickets in desktop A's index",
          async () => {
            const rows = await steps.rowsAt(a.url, alice, hosted.workspaceId);
            return rows.filter((row) => row.key).length === titles.length
              ? rows
              : undefined;
          },
          REPLICATION_MS,
        );

        gateway.cut();
        await expect(fetch(`${gateway.url}/ready`)).rejects.toThrow();

        const offline = await steps.rowsAt(a.url, alice, hosted.workspaceId);
        const byTitle = (rows: { title: string }[]) =>
          rows.map((row) => row.title).sort((x, y) => x.localeCompare(y));
        expect(byTitle(offline)).toEqual(byTitle(held));
        expect(byTitle(offline)).toEqual(
          [...titles].sort((x, y) => x.localeCompare(y)),
        );
        expect(offline.map((row) => row.key).filter(Boolean)).toHaveLength(
          titles.length,
        );
        const resolved = await steps.resolveAt(
          a.url,
          alice,
          hosted.workspaceId,
          held[0].key!,
        );
        expect(resolved).toMatchObject({
          kind: "TICKET",
          ticketId: held[0].id,
        });
      } finally {
        await owner.peer.stop();
        await gateway.stop();
      }
    },
  );
});
