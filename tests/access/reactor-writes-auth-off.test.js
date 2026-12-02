// The plugin with auth off, as vetra and dev run. reactor-writes-helpers.js says what
// the suite covers.
import { beforeAll, describe, expect, it } from "vitest";
import { startTestSwitchboard } from "../harness/switchboard/index.ts";
import {
  PLUGIN,
  EXECUTE,
  renameAction,
  graphql,
  driveName,
  useIdentities,
} from "./reactor-writes-helpers.js";

/** @typedef {import("../harness/renown/index.ts").RenownDouble} RenownDouble */
/** @typedef {import("../harness/renown/index.ts").TestIdentity} TestIdentity */
/** @typedef {import("../harness/switchboard/index.ts").TestSwitchboard} TestSwitchboard */

describe("reactor subgraph writes", () => {
  const ids = useIdentities();
  /** @type {TestIdentity} */
  let mia;
  /** @type {RenownDouble} */
  let renown;
  beforeAll(() => {
    ({ renown, mia } = ids());
  });

  it("with the plugin and auth off, as vetra and dev run, any caller still writes", async () => {
    const sb = await startTestSwitchboard({
      renown,
      signInAs: "reactor-writes-bot",
      plugins: PLUGIN,
    });
    try {
      const drive = await sb.client.write.drives.create({
        global: { name: "vetra" },
        slug: "vetra",
      });
      await drive.readable;
      const result = await graphql(
        `${sb.url}/graphql/r`,
        EXECUTE,
        { id: drive.documentId, actions: [renameAction("renamed by mia")] },
        mia,
      );
      expect(result.errors).toEqual([]);
      await expect(driveName(sb, drive.documentId)).resolves.toBe(
        "renamed by mia",
      );
    } finally {
      await sb.stop();
    }
  }, 120_000);
});
