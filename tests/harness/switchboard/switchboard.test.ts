import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Spike } from "../../../spikes/q18/model/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "./index.js";
import { RenownDouble } from "../renown/index.js";

describe("in-process Switchboard harness", () => {
  let renown: RenownDouble;
  let switchboard: TestSwitchboard;

  beforeAll(async () => {
    renown = await RenownDouble.start();
    switchboard = await startTestSwitchboard({
      renown,
      signInAs: "harness-bot",
      package: { documentModels: `${REPO_ROOT}/spikes/q18/model/index.ts` },
    });
  }, 120_000);

  afterAll(async () => {
    await switchboard?.stop();
    await renown?.stop();
  });

  it("serves the test package's model and applies its operations", async () => {
    const { client } = switchboard;
    const drive = await client.write.drives.create({
      global: { name: "harness" },
      slug: "harness",
    });
    await drive.readable;
    const document = await client.read.newDocument(
      Spike.documentModel.global.id,
    );
    const added = await client.write.drives.addFile(drive.documentId, document);
    await added.readable;
    const handle = await client.write.execute(added.documentId, "main", [
      Spike.actions.increment({ by: 2 }),
    ]);
    const updated = await handle.document();
    if (!Spike.utils.isDocumentOfType(updated)) {
      throw new Error("not a spike");
    }
    expect(updated.state.global.counter).toBe(2);
    expect(switchboard.identity.address).toBe(
      renown.lookups.find((l) => l.found)?.address,
    );
  });
});
