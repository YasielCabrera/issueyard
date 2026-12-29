// Q35 (13 "Powerhouse behavior to verify", 02 "Attachments"). The spike failed:
// bytes attached on a desktop that only replicates the workspace stayed on
// that desktop (docs/spikes/q35/README.md). The fallback is built: the replica's
// attachment routes forward to the owner, so a file attached on desktop A
// reads back on the owner and on desktop B.
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { topologyEnabled } from "./enabled.ts";

describe.skipIf(!topologyEnabled)("Q35: attachments on a replica", () => {
  it(
    "stores a file attached on a replica on the owner, and reads it back on the owner and on another desktop",
    { tags: ["slow"], timeout: 900_000 },
    async () => {
      const { topologyWorld, eventually } = await import("./world.ts");
      const steps = await import("./replica-steps.ts");
      const { attachmentRoute } =
        await import("../../ui/lib/attachment-client.ts");
      const { Issue } = await import("../../document-models/issue/index.ts");
      const world = await topologyWorld();
      const { a, b } = world.desktops;
      const alice = a.owner;
      const hosted = await steps.hostedWorkspace(world, "files", ["FL"]);
      const route = (base: string, resource: string) =>
        attachmentRoute(
          world.homeUrl + "/attachments/" + resource,
          world.homeUrl,
          base === world.homeUrl ? undefined : base,
          hosted.driveId,
        );
      await steps.attach(a, world.homeUrl, hosted.driveId);
      await steps.attach(b, world.homeUrl, hosted.driveId);
      const desktopA = await steps.connect(
        world,
        "desktop-a-connect",
        `${a.url}/graphql`,
        hosted.driveId,
      );
      try {
        const write = await steps.issueWriter(desktopA, hosted);
        const bytes = Uint8Array.from([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
        ]);
        const hash = createHash("sha256").update(bytes).digest("hex");
        const issueId = await write("with a file");
        await (
          await desktopA.peer.client.write.execute(issueId, "main", [
            Issue.actions.addAttachment({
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
          "the issue on the owner",
          async () =>
            (await steps.rowsAt(world.homeUrl, alice, hosted.workspaceId)).find(
              (row) => row.id === issueId,
            ),
          steps.REPLICATION_MS,
        );

        const headers = async () => ({
          authorization: `Bearer ${await alice.bearerToken()}`,
        });
        const reserved = await fetch(route(a.url, "reservations"), {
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
        expect(reserved.status).toBe(201);
        const { reservationId } = (await reserved.json()) as {
          reservationId: string;
        };
        const uploaded = await fetch(
          route(a.url, `reservations/${reservationId}`),
          {
            method: "PUT",
            headers: {
              "content-type": "application/octet-stream",
              ...(await headers()),
            },
            body: bytes,
          },
        );
        expect(uploaded.status).toBe(200);
        for (const base of [world.homeUrl, a.url, b.url]) {
          const response = await fetch(
            route(base, `${hash}?documentId=${issueId}`),
            { headers: await headers() },
          );
          expect(response.status).toBe(200);
          expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
        }
      } finally {
        await desktopA.peer.stop();
      }
    },
  );
});
