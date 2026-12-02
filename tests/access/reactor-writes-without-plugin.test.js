// Without the reactor-writes plugin. reactor-writes-helpers.js says what
// the suite covers.
import { beforeAll, describe, expect, it } from "vitest";
import { startTestSwitchboard } from "../harness/switchboard/index.ts";
import {
  hostedAuth,
  EXECUTE,
  renameAction,
  graphql,
  workspaceDrive,
  driveName,
  useIdentities,
} from "./reactor-writes-helpers.js";

/** @typedef {import("../harness/renown/index.ts").RenownDouble} RenownDouble */
/** @typedef {import("../harness/renown/index.ts").TestIdentity} TestIdentity */
/** @typedef {import("../harness/switchboard/index.ts").TestSwitchboard} TestSwitchboard */

describe("reactor subgraph writes", () => {
  const ids = useIdentities();
  /** @type {TestIdentity} */
  let operator;
  /** @type {TestIdentity} */
  let mia;
  /** @type {RenownDouble} */
  let renown;
  beforeAll(() => {
    ({ renown, operator, mia } = ids());
  });

  it("without the plugin, a member's execute is stored, signed by the Switchboard", async () => {
    const sb = await startTestSwitchboard({
      renown,
      signInAs: "reactor-writes-bot",
      auth: hostedAuth(operator.address),
    });
    try {
      const id = await workspaceDrive(sb, mia.address);
      const result = await graphql(
        `${sb.url}/graphql/r`,
        EXECUTE,
        { id, actions: [renameAction("renamed by mia")] },
        mia,
      );
      expect(result.errors).toEqual([]);
      await expect(driveName(sb, id)).resolves.toBe("renamed by mia");
    } finally {
      await sb.stop();
    }
  }, 120_000);
});
