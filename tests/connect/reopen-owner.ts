/** The allocator and server processors are process-wide. Reopen a seeded
 * Switchboard in its own worker so two owners have entirely separate stores. */
import { on } from "node:events";
import { parentPort, workerData } from "node:worker_threads";
import { enableNativeTs } from "../harness/native-ts.ts";

enableNativeTs();
const { startTracker } = await import("../harness/tracker/index.js");
const { RenownDouble } = await import("../harness/renown/index.js");
const { readOperations } = await import("../harness/two-reactors/index.js");
const { dataDir, port, renownUrl, id } = workerData as {
  dataDir: string;
  port: number;
  renownUrl: string;
  id: string;
};
process.env.RENOWN_URL = renownUrl;
// Both servers verify credentials with the original double. It retains
// the delegation for this installation across the restart.
const renown = await RenownDouble.start({ publicUrl: renownUrl });
const tracker = await startTracker({
  dataDir,
  port,
  renown,
  signInAs: "second-owner",
});
const channel = parentPort!;
const { client, identity } = tracker.switchboard;
channel.postMessage(identity.appKey);
for await (const [request] of on(channel, "message")) {
  switch (request) {
    case "issue":
      channel.postMessage((await client.read.get(id)).state);
      break;
    case "history":
      channel.postMessage(await readOperations(client, id));
      break;
    case "stop":
      await tracker.stop();
      await renown.stop();
      channel.postMessage("stopped");
      channel.close();
  }
  if (request === "stop") break;
}
