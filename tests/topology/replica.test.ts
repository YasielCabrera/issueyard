// Desktop replicas against the hosted owner, across processes (02 "Replicas",
// 05 "Provisional key", 10 "Pairing"): a desktop's Switchboard replicates a
// hosted workspace through `attachReplica`, serves it from its own index, signs
// nothing as the bot there, numbers nothing while cut off, and serves no MCP
// route.
import { describe, expect, it } from "vitest";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.ts";
import { topologyEnabled } from "./enabled.ts";
import { REPLICATION_MS, type Row } from "./replica-steps.ts";

describe.skipIf(!topologyEnabled)("desktop replicas", () => {
  // AC 02-4
  it(
    "replicates a workspace, lists from its own index and signs no bot operation during a day on the owner",
    { tags: ["slow"], timeout: 900_000 },
    async () => {
      const { topologyWorld, eventually } = await import("./world.ts");
      const steps = await import("./replica-steps.ts");
      const { Ticket } = await import("../../document-models/ticket/index.ts");
      const world = await topologyWorld();
      const { a } = world.desktops;
      const alice = a.owner;
      const hosted = await steps.hostedWorkspace(world, "day");
      const owner = await steps.connect(
        world,
        "owner-connect",
        `${world.homeUrl}/graphql`,
        hosted.driveId,
      );
      try {
        const write = await steps.ticketWriter(owner, hosted);
        const tickets: string[] = [];
        for (let n = 1; n <= 4; n += 1) tickets.push(await write(`seed ${n}`));

        await steps.attach(a, world.homeUrl, hosted.driveId);
        const numbered = (rows: Row[], count: number) =>
          rows.filter((row) => row.key).length === count ? rows : undefined;
        await eventually("the seeded tickets in desktop A's index", async () =>
          numbered(await steps.rowsAt(a.url, alice, hosted.workspaceId), 4),
        );

        // A day on the owner: new tickets and a run of edits.
        for (let n = 5; n <= 14; n += 1) tickets.push(await write(`day ${n}`));
        for (let round = 0; round < 8; round += 1) {
          for (const id of tickets.slice(0, 6)) {
            await (
              await owner.peer.client.write.execute(id, "main", [
                Ticket.actions.setTitle({
                  title: `edit ${round} of ${id.slice(0, 4)}`,
                  at: new Date().toISOString(),
                }),
              ])
            ).readable;
          }
        }
        const rows = await eventually(
          "the day in desktop A's index",
          async () => {
            const found = await steps.rowsAt(a.url, alice, hosted.workspaceId);
            return found.filter((row) => row.key).length === 14 &&
              found.some((row) => row.title.startsWith("edit 7"))
              ? found
              : undefined;
          },
        );
        expect(rows).toHaveLength(14);

        const workspace = await steps.readGlobal<{
          rosters: Record<string, string>;
        }>(owner, hosted.workspaceId);
        const ids = [
          hosted.workspaceId,
          hosted.projectId,
          ...Object.values(workspace!.rosters),
          ...tickets,
        ];
        owner.pull();
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        expect(
          await steps.signedBy(owner.peer, ids, await steps.appKeyOf(a)),
        ).toBe(0);
        expect(
          await steps.signedBy(owner.peer, ids, world.hostedBotKey),
        ).toBeGreaterThan(0);
      } finally {
        await owner.peer.stop();
      }
    },
  );

  // AC 05-34
  it(
    "shows a ticket made on a desktop cut off from its owner without a number, opens current and moved keys, and shows the owner's number after reconnecting",
    { tags: ["slow"], timeout: 900_000 },
    async () => {
      const { topologyWorld, eventually } = await import("./world.ts");
      const steps = await import("./replica-steps.ts");
      const { startGateway } = await import("./replica-gateway.ts");
      const { Ticket } = await import("../../document-models/ticket/index.ts");
      const world = await topologyWorld();
      const { a } = world.desktops;
      const alice = a.owner;
      const hosted = await steps.hostedWorkspace(world, "offline", [
        "OF",
        "OG",
      ]);
      const [other] = hosted.projectIds.slice(1);
      const gateway = await startGateway("home.test");
      const owner = await steps.connect(
        world,
        "owner-connect",
        `${world.homeUrl}/graphql`,
        hosted.driveId,
      );
      let desktopA: Awaited<ReturnType<typeof steps.connect>> | undefined;
      try {
        const write = await steps.ticketWriter(owner, hosted);
        const moved = await write("will move");
        const kept = await write("stays");
        const keyOf = async (id: string) =>
          eventually(
            "the owner's number",
            async () =>
              (
                await steps.rowsAt(world.homeUrl, alice, hosted.workspaceId)
              ).find((row) => row.id === id)?.key,
          );
        const formerKey = await keyOf(moved);
        const keptKey = await keyOf(kept);
        const target = await steps.readGlobal<{
          statuses: { id: string; category: string }[];
        }>(owner, other!);
        await (
          await owner.peer.client.write.execute(moved, "main", [
            Ticket.actions.moveToProject({
              projectId: other!,
              statusId: target!.statuses.find(
                (status) => status.category === "UNSTARTED",
              )!.id,
              labelIds: [],
              at: new Date().toISOString(),
            } as never),
          ])
        ).readable;
        const currentKey = await eventually(
          "the moved ticket's new number",
          async () => {
            const key = (
              await steps.rowsAt(world.homeUrl, alice, hosted.workspaceId)
            ).find((row) => row.id === moved)?.key;
            return key?.startsWith("OG-") ? key : undefined;
          },
        );

        await steps.attach(a, gateway.url, hosted.driveId);
        await eventually(
          "both tickets numbered in desktop A's index",
          async () => {
            const found = await steps.rowsAt(a.url, alice, hosted.workspaceId);
            return found.filter((row) => row.key).length === 2 &&
              found.some((row) => row.key?.startsWith("OG-"))
              ? found
              : undefined;
          },
        );

        gateway.cut();
        desktopA = await steps.connect(
          world,
          "desktop-a-connect",
          `${a.url}/graphql`,
          hosted.driveId,
        );
        const writeOnA = await steps.ticketWriter(desktopA, hosted);
        // The index reads a provisional key's fragment as letters and digits
        // only, so a document id that starts otherwise is made again.
        let created = await writeOnA("made while offline");
        for (
          let tries = 0;
          tries < 8 && !/^[0-9A-Za-z]{4}/.test(created);
          tries += 1
        ) {
          created = await writeOnA("made while offline");
        }
        await eventually("the ticket in desktop A's index", async () =>
          (await steps.rowsAt(a.url, alice, hosted.workspaceId)).find(
            (row) => row.id === created,
          ),
        );
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        const offline = (
          await steps.rowsAt(a.url, alice, hosted.workspaceId)
        ).find((row) => row.id === created);
        expect(offline).toMatchObject({
          key: null,
          title: "made while offline",
        });

        const current = await steps.resolveAt(
          a.url,
          alice,
          hosted.workspaceId,
          currentKey,
        );
        expect(current).toMatchObject({ kind: "TICKET", ticketId: moved });
        const former = await steps.resolveAt(
          a.url,
          alice,
          hosted.workspaceId,
          formerKey,
        );
        expect(former).toMatchObject({ kind: "MOVED", ticketId: moved });
        const stays = await steps.resolveAt(
          a.url,
          alice,
          hosted.workspaceId,
          keptKey,
        );
        expect(stays).toMatchObject({ kind: "TICKET", ticketId: kept });
        const provisional = await steps.resolveAt(
          a.url,
          alice,
          hosted.workspaceId,
          `OF-·${created.slice(0, 4)}`,
        );
        expect(provisional).toMatchObject({
          kind: "TICKET",
          ticketId: created,
        });

        gateway.resume();
        const key = await eventually(
          "the owner's number on desktop A",
          async () =>
            (await steps.rowsAt(a.url, alice, hosted.workspaceId)).find(
              (row) => row.id === created,
            )?.key,
        );
        const onOwner = (
          await steps.rowsAt(world.homeUrl, alice, hosted.workspaceId)
        ).find((row) => row.id === created);
        expect(key).toBe(onOwner?.key);
      } finally {
        await desktopA?.peer.stop();
        await owner.peer.stop();
        await gateway.stop();
      }
    },
  );

  // AC 10-24
  it(
    "pairs an agent over https on the hosted Switchboard, while a desktop that only replicates serves no MCP route and pairs none",
    { tags: ["slow"], timeout: 600_000 },
    async () => {
      const { topologyWorld, eventually } = await import("./world.ts");
      const steps = await import("./replica-steps.ts");
      const world = await topologyWorld();
      const { a } = world.desktops;
      const alice = a.owner;
      const hosted = await steps.hostedWorkspace(world, "agents");
      const pairing = async (url: string) =>
        fetch(`${url}/api/ticket-landia/agents/pairings`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
            authorization: `Bearer ${await alice.bearerToken()}`,
          },
          body: JSON.stringify({
            workspaceId: hosted.workspaceId,
            label: "Claude Code",
            access: "tickets",
            mayPostToGitHub: false,
            defaultProjectId: null,
          }),
        });
      expect(world.homeUrl.startsWith("https://")).toBe(true);
      expect((await pairing(world.homeUrl)).status).toBe(201);

      await steps.attach(a, world.homeUrl, hosted.driveId);
      await eventually(
        "the workspace on desktop A",
        async () => {
          const found = await steps.callIndex<{
            resolveRef: { kind: string };
          }>(
            a.url,
            alice,
            `query ($workspaceId: PHID!) { resolveRef(workspaceId: $workspaceId, ref: "RP-1") { kind } }`,
            { workspaceId: hosted.workspaceId },
          );
          return found.errors === undefined;
        },
        REPLICATION_MS,
      );
      const replicaPairing = await pairing(a.url);
      expect(replicaPairing.status).toBe(404);
      const mcp = await fetch(`${a.url}/api/ticket-landia/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
          authorization: `Bearer ${await alice.bearerToken()}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(mcp.status).toBe(404);
    },
  );
});
