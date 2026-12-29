import { driveText } from "../strings/drive.js";
import { useStoredDraft } from "../lib/draft.js";
import type { DriveScope } from "../lib/drive-session.js";

// Text which has not been submitted yet lives outside the signed operation
// log. It must survive a sign-in redirect without following another account,
// organization or document into the editor.
function identity(scope: DriveScope) {
  const { workspace, me, driveId } = scope;
  const { url, appKey } = workspace.state.global.switchboard;
  return [me, url, appKey, workspace.header.id, driveId];
}

const prefix = "issueyard:editor-draft:v1:";
export function draftPrefix(scope: DriveScope) {
  return prefix + JSON.stringify(identity(scope)).slice(0, -1) + ",";
}

export function draftKey(scope: DriveScope, subject: string, field: string) {
  return prefix + JSON.stringify([...identity(scope), subject, field]);
}

export const draftWarning = driveText("drive.draft.temporary");

export function useDraft<T>(
  scope: DriveScope,
  subject: string,
  field: string,
  empty: T,
) {
  return useStoredDraft(draftKey(scope, subject, field), empty);
}
