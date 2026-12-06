// The operator procedure of 15 "Move a workspace to a cloud home" (15-12):
// move a seeded workspace from a desktop to the deployment, with equal
// counts, the next ticket numbered by the cloud, and `CANCEL` before
// `SET_SWITCHBOARD` leaving the desktop as owner with every job running.
//
// Not written yet: it needs `moveWorkspace` (L7b, merged after this lane) and
// a desktop Switchboard beside the deployment, which the topology layer builds
// (tests/topology/move.test.ts). The move's own topology test covers the same
// phases against the stand-in; this file takes them to TICKET_LANDIA_STAGING_URL
// once a desktop can be pointed at it.
import { describe, it } from "vitest";
import { stagingEnabled } from "./env.ts";

describe.skipIf(!stagingEnabled)(
  "moving a workspace to the deployment (15)",
  () => {
    // AC 15-12
    it.todo(
      "moves a seeded workspace: counts match, the cloud numbers the next ticket, and CANCEL keeps the desktop owner",
    );
  },
);
