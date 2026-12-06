// The topology layer's first test (16 "Layers", criterion 10): Postgres, the
// hosted Switchboard and two desktop hosts from one compose file, and a
// ticket made on one desktop reaches the other.
//
// Both desktops replicate the hosted workspace through `attachReplica`
// (L7a's replica reactor, spike S1). A ticket goes from desktop A's Connect to
// A's own Switchboard, on to the hosted Switchboard, which numbers and
// indexes it, and reaches desktop B's Switchboard and the index B's Connect
// reads.
import { describe, it } from "vitest";
import { topologyEnabled } from "./enabled.ts";

describe.skipIf(!topologyEnabled)("the compose topology", () => {
  // AC 16-10
  it(
    "shows a ticket created on desktop A in desktop B's index",
    { tags: ["slow"], timeout: 900_000 },
    async () => {
      const { topologyWorld } = await import("./world.ts");
      const { ticketAcrossDesktops } =
        await import("./ticket-across-desktops.ts");
      await ticketAcrossDesktops(await topologyWorld());
    },
  );
});
