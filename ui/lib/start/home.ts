import {
  chooseHome,
  chosenHome,
  isHomeUrl,
  rememberAccount,
  sameHome,
  seenFromHere,
} from "../home-store.js";
import type { StartTask } from "./context.js";

/**
 * A device that still points at the old home reads the account there, finds
 * the new `homeUrl` that `changeHome` wrote, stores it, and on a desktop
 * replicates the new home's drive in place of the old one (04 "Changing
 * home", steps 4 and 6). A home that can't be reached leaves the device
 * where it was until the next start.
 */
export const followHome: StartTask = async (context) => {
  const pointed = chosenHome() ?? context.localOrigin;
  if (!pointed) return;
  const old = await context.apiFor(pointed).account();
  const named = old?.homeUrl ?? context.homeUrl;
  const next = named && seenFromHere(named);
  if (
    !old ||
    !next ||
    !isHomeUrl(next) ||
    sameHome(next, pointed) ||
    (context.current && !context.current())
  )
    return;

  const fresh = await context.apiFor(next).account();
  if (
    !fresh ||
    fresh.address.toLowerCase() !== old.address.toLowerCase() ||
    !fresh.homeUrl ||
    !sameHome(seenFromHere(fresh.homeUrl), next) ||
    (context.current && !context.current())
  )
    return;
  if (context.local) {
    await context.local.attachReplica({
      ownerUrl: next,
      driveId: fresh.driveId,
      membershipId: null,
    });
    if (context.current && !context.current()) return;
    if (old.driveId !== fresh.driveId)
      await context.local.detachReplica({ driveId: old.driveId });
  }
  if (context.current && !context.current()) return;
  rememberAccount(fresh);
  chooseHome(new URL(next).origin);
};
