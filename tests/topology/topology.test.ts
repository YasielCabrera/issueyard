// The topology layer's first test (16 "Layers", criterion 10): Postgres, the
// hosted Switchboard and two desktop hosts from one compose file, and a
// ticket made on one desktop reaches the other.
//
// Until L7a's replicas exist, a desktop's Switchboard can't hold a hosted
// workspace (13 Q26), so each desktop's Connect is the client peer of
// tests/harness/two-reactors: a reactor built as Connect builds its own,
// signed as the account that claimed that desktop, attached to the hosted
// drive with `addRemoteDrive`. The ticket goes from desktop A's Connect
// to the hosted Switchboard, which indexes it, and reaches desktop B's
// Connect and the index it reads. When replicas land, the `reachesDesktopB`
// step reads desktop B's own Switchboard instead.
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
