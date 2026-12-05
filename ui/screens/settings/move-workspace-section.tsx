// Owner: lane L7b. Settings → Workspace → General: the entry to move the workspace to a cloud home (04 "Moving a workspace"; offered only to an owner, on the desktop that owns it).
import type { Role, WorkspaceDocument } from "../../lib/workspace.js";

export function MoveWorkspaceSection(_props: {
  workspace: WorkspaceDocument;
  role: Role | null;
}) {
  return null;
}
