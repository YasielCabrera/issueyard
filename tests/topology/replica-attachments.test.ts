// Spike Q35 (13 "Powerhouse behavior to verify", 02 "Attachments"): where do
// an attachment's bytes go when it is attached on a desktop that only
// replicates the workspace? Opt-in, because it records an answer and asserts
// none: run it with
//   tests/topology/run.sh tests/topology/replica-attachments.test.ts
// and read the `Q35 RESULT` line.
import { createHash, randomUUID } from "node:crypto";
import { describe, it } from "vitest";
import { topologyEnabled } from "./enabled.ts";

const asked = (process.env.TOPOLOGY_VITEST_ARGS ?? "").includes(
  "replica-attachments",
);

describe.skipIf(!topologyEnabled || !asked)(
  "Q35: attachments on a replica",
  () => {
    it(
      "records which Switchboard holds the bytes",
      { timeout: 900_000 },
      async () => {
        const { topologyWorld, eventually } = await import("./world.ts");
        const steps = await import("./replica-steps.ts");
        const { Ticket } =
          await import("../../document-models/ticket/index.ts");
        const world = await topologyWorld();
        const { a, b } = world.desktops;
        const alice = a.owner;
        const hosted = await steps.hostedWorkspace(world, "files", ["FL"]);
        await steps.attach(a, world.homeUrl, hosted.driveId);
        await steps.attach(b, world.homeUrl, hosted.driveId);
        const desktopA = await steps.connect(
          world,
          "desktop-a-connect",
          `${a.url}/graphql`,
          hosted.driveId,
        );
        const result: Record<string, unknown> = {};
        try {
          const write = await steps.ticketWriter(desktopA, hosted);
          const bytes = Uint8Array.from([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
          ]);
          const hash = createHash("sha256").update(bytes).digest("hex");
          const ticketId = await write("with a file");
          await (
            await desktopA.peer.client.write.execute(ticketId, "main", [
              Ticket.actions.addAttachment({
                id: randomUUID(),
                ref: `attachment://v1:${hash}`,
                name: "pixel.png",
                mimeType: "image/png",
                sizeBytes: bytes.length,
                at: new Date().toISOString(),
              }),
            ])
          ).readable;
          await eventually(
            "the ticket on the owner",
            async () =>
              (
                await steps.rowsAt(world.homeUrl, alice, hosted.workspaceId)
              ).find((row) => row.id === ticketId),
            steps.REPLICATION_MS,
          );

          const headers = async () => ({
            authorization: `Bearer ${await alice.bearerToken()}`,
          });
          const reserved = await fetch(`${a.url}/attachments/reservations`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(await headers()),
            },
            body: JSON.stringify({
              mimeType: "image/png",
              fileName: "pixel.png",
              clientHash: hash,
              sizeBytes: bytes.length,
            }),
          });
          result.reserveOnReplica = reserved.status;
          if (reserved.status === 201) {
            const { reservationId } = (await reserved.json()) as {
              reservationId: string;
            };
            const uploaded = await fetch(
              `${a.url}/attachments/reservations/${reservationId}`,
              {
                method: "PUT",
                headers: {
                  "content-type": "application/octet-stream",
                  ...(await headers()),
                },
                body: bytes as Uint8Array<ArrayBuffer>,
              },
            );
            result.uploadToReplica = uploaded.status;
          }
          await new Promise((resolve) => setTimeout(resolve, 10_000));
          for (const [name, base] of [
            ["ownerHolds", world.homeUrl],
            ["desktopAHolds", a.url],
            ["desktopBHolds", b.url],
          ] as const) {
            const response = await fetch(
              `${base}/attachments/${hash}?documentId=${ticketId}`,
              { headers: await headers() },
            );
            result[name] = response.status;
          }
        } finally {
          await desktopA.peer.stop();
          console.log(`Q35 RESULT ${JSON.stringify(result)}`);
        }
      },
    );
  },
);
