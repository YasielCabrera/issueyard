// Where this window's documents live (02 "Read path"). Web Connect runs a
// reactor of its own and keeps a copy of each drive it attaches. Desktop
// Connect is a client of the local Switchboard and keeps none: a drive is
// there when the Switchboard holds it, as its own or as a replica.
import { relistAppDrives } from "@powerhousedao/connect-core/runtime";
import {
  ambientRenownTokenProvider,
  getPHStore,
} from "@powerhousedao/reactor-browser";
import { localSwitchboardOrigin } from "./first-run.js";
import { sameHome } from "./home-store.js";
import { graphqlIndexApi, type IndexApi } from "./index-api.js";

/** Whether Connect in this window runs a reactor of its own. Valid once Connect has booted. */
export function keepsLocalCopy(): boolean {
  return getPHStore()?.reactorClientModule !== undefined;
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Lists the drives again until `driveId` is among them: a replica's drive arrives with its first pull. */
export async function untilListed(
  driveId: string,
  options: {
    relist?: () => Promise<void>;
    listed?: () => readonly { header: { id: string } }[] | undefined;
    timeoutMs?: number;
    pauseMs?: number;
  } = {},
): Promise<void> {
  const relist = options.relist ?? relistAppDrives;
  const listed = options.listed ?? (() => getPHStore()?.drives);
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);
  for (;;) {
    await relist();
    if (listed()?.some((drive) => drive.header.id === driveId)) return;
    if (Date.now() >= deadline)
      throw new Error("The workspace didn't reach this computer in time.");
    await sleep(options.pauseMs ?? 500);
  }
}

/**
 * Makes the drive that the Switchboard at `owner` serves readable through
 * the local one: a drive owned elsewhere becomes a replica there first (04
 * "First run", step 6).
 */
export async function attachOnSwitchboard(
  owner: string,
  driveId: string,
  local: IndexApi | undefined = localIndexApi(),
): Promise<void> {
  const localOrigin = localSwitchboardOrigin(getPHStore()?.defaultDrivesUrl);
  if (local && localOrigin && !sameHome(owner, localOrigin))
    await local.attachReplica({ ownerUrl: owner, driveId, membershipId: null });
  await untilListed(driveId);
}

function localIndexApi(): IndexApi | undefined {
  const origin = localSwitchboardOrigin(getPHStore()?.defaultDrivesUrl);
  return origin
    ? graphqlIndexApi({ origin, token: ambientRenownTokenProvider })
    : undefined;
}
