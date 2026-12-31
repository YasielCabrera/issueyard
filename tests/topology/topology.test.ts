// The topology layer's first test (16 "Layers", criterion 10): Postgres, the
// hosted Switchboard and two desktop hosts from one compose file, and an
// issue made on one desktop reaches the other.
import { describe, it } from "vitest";
import { topologyEnabled } from "./enabled.ts";

describe.skipIf(!topologyEnabled)("the compose topology", () => {
  // AC 16-10
  it(
    "shows an issue created on desktop A in desktop B's index",
    { tags: ["slow"], timeout: 900_000 },
    async () => {
      const { topologyWorld } = await import("./world.ts");
      const { issueAcrossDesktops } =
        await import("./issue-across-desktops.ts");
      await issueAcrossDesktops(await topologyWorld());
    },
  );
});
