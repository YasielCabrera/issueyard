import { reactorDriveDocumentModelModule } from "@powerhousedao/reactor-drive";
import * as models from "../../../document-models/index.js";
import type { TestIdentity } from "../renown/index.js";
import {
  startClientPeer,
  type ClientPeer,
  type ClientPeerOptions,
} from "../two-reactors/index.js";
import type { Tracker } from "./index.js";

/** Every version of the project's models, with the group and drive models. */
export const trackerModels: object[] = [
  reactorDriveDocumentModelModule,
  ...Object.entries(models).flatMap(([name, model]) =>
    /V\d+$/.test(name) ? [model] : [],
  ),
];

/** A client peer of the tracker's Switchboard with the project's models. */
export function trackerPeer(
  tracker: Tracker,
  name: string,
  identity: TestIdentity,
  options: Pick<ClientPeerOptions, "featureFlags"> = {},
) {
  return startClientPeer({
    name,
    identity,
    renown: tracker.renown,
    switchboard: tracker.switchboard,
    documentModels: trackerModels,
    ...options,
  });
}

/** A `trackerPeer` kept in `peers` for the cleanup, with the drive attached. */
export async function trackerDevice(
  tracker: Tracker,
  peers: ClientPeer[],
  driveId: string,
  name: string,
  identity: TestIdentity,
) {
  const peer = await trackerPeer(tracker, name, identity);
  peers.push(peer);
  const remote = await peer.attachDrive(driveId);
  return { peer, pull: () => peer.syncManager.triggerPull(remote) };
}
export type TrackerDevice = Awaited<ReturnType<typeof trackerDevice>>;
