// The plugin under the hosted auth settings. reactor-writes-helpers.js says what
// the suite covers.
import { setDriveName } from "@powerhousedao/shared/document-drive";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { REFUSAL } from "../../hosts/switchboard/plugins/reactor-writes.js";
import { startTestSwitchboard } from "../harness/switchboard/index.ts";
import { startClientPeer } from "../harness/two-reactors/index.ts";
import {
  PLUGIN,
  hostedAuth,
  EXECUTE,
  DELETE,
  CREATE,
  renameAction,
  graphql,
  graphqlOverWebSocket,
  eventually,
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

  describe("with the plugin", () => {
    /** @type {TestSwitchboard} */
    let sb;
    /** @type {string} */
    let id;

    beforeAll(async () => {
      sb = await startTestSwitchboard({
        renown,
        signInAs: "reactor-writes-bot",
        auth: hostedAuth(operator.address),
        plugins: PLUGIN,
      });
    }, 120_000);

    afterAll(() => sb?.stop());

    // Each test renames its own drive.
    beforeEach(async () => {
      id = await workspaceDrive(sb, mia.address);
    });

    // AC 14-24
    it("refuses a member's write mutations on /graphql/r, the supergraph and the WebSocket", async () => {
      const refusal = `Forbidden: insufficient permissions ${REFUSAL}`;
      const variables = { id, actions: [renameAction("renamed by mia")] };
      for (const path of ["/graphql/r", "/graphql"]) {
        const url = sb.url + path;
        const result = await graphql(url, EXECUTE, variables, mia);
        expect(result.errors, path).toEqual([refusal]);
      }
      await expect(
        graphqlOverWebSocket(sb, EXECUTE, variables, mia),
      ).resolves.toEqual([refusal]);
      const deleted = await graphql(`${sb.url}/graphql/r`, DELETE, { id }, mia);
      expect(deleted.errors).toEqual([refusal]);
      const created = await graphql(
        `${sb.url}/graphql/r`,
        CREATE,
        { parent: id },
        mia,
      );
      expect(created.errors).toEqual([refusal]);
      await expect(driveName(sb, id)).resolves.toBe("workspace");
    });

    // AC 14-24
    it("lets an admin write through /graphql/r", async () => {
      const result = await graphql(
        `${sb.url}/graphql/r`,
        EXECUTE,
        { id, actions: [renameAction("renamed by the operator")] },
        operator,
      );
      expect(result.errors).toEqual([]);
      await expect(driveName(sb, id)).resolves.toBe("renamed by the operator");
    });

    // AC 14-24
    it("still stores a member's write that arrives by sync", async () => {
      const peer = await startClientPeer({
        name: "mia",
        identity: mia,
        renown,
        switchboard: sb,
        documentModels: [],
      });
      try {
        const remote = await peer.attachDrive(id);
        await eventually(async () => {
          peer.syncManager.triggerPull(remote);
          return (await peer.client.read.get(id).catch(() => null)) !== null;
        }, "the drive reaches mia's peer");
        const write = await peer.client.write.execute(id, "main", [
          setDriveName({ name: "renamed by mia through sync" }),
        ]);
        await write.readable;
        await eventually(
          async () =>
            (await driveName(sb, id)) === "renamed by mia through sync",
          "mia's synced write reaches the Switchboard",
        );
      } finally {
        await peer.stop();
      }
    }, 60_000);
  });
});
