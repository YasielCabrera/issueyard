/** Owner: lane L7b. Moving a workspace to a cloud home (02 "Moving a workspace to a cloud home"; 18 `moveWorkspace`). */
import type { AdminContext } from "./admin.js";
import type {
  MovePhase,
  MoveStatusRow,
  SubgraphHost,
} from "./sharing-types.js";

export function moveWorkspace(
  _ctx: AdminContext,
  _host: SubgraphHost,
  _args: { workspaceId: string; phase: MovePhase; peerUrl: string },
): Promise<MoveStatusRow> {
  throw new Error("not built: moveWorkspace");
}
