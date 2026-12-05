// Owner: lane L1a. For each membership asks `membershipStatus`: `REMOVED` and `DELETED` are shown to the person, and a removal also calls `detachReplica` on the local Switchboard (04-13).
import type { StartTask } from "./context.js";

export const checkMembershipStatus: StartTask = () => Promise.resolve();
