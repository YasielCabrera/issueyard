import type { DriveWrites } from "../../lib/drive-context.js";
import { markLocalDriveWrite } from "@powerhousedao/reactor-browser";
import { getFullReactorClient } from "../../lib/reactor.js";
import { Plan } from "document-models/plan";
import { planPolicy } from "../../../document-models/plan/policy.js";
import { checkIssueWrite } from "../issue/writer.js";
import { at, newId } from "../../lib/dispatch.js";
import type { WorkspaceState } from "../../lib/workspace.js";
import { notifyDriveChanged } from "../../lib/workspace.js";
import { PLAN_TYPE } from "../../lib/workspace.js";

/** Stores a new plan on the issue and returns its document id. */
export async function createPlan(input: {
  driveId: string;
  writes?: DriveWrites;
  workspace: WorkspaceState;
  issueId: string;
  title: string;
  body?: string;
  beforeWrite?: (documentId: string, actionId: string) => void;
}) {
  const client = getFullReactorClient(input.writes);
  if (!client) throw new Error("The reactor isn't open.");
  const draft = await client.read.newDocument(PLAN_TYPE);
  const policy = planPolicy(
    input.workspace.rosters,
    input.workspace.switchboard.address ?? "",
  );
  (draft.state as { auth?: unknown }).auth = policy;
  draft.header.name = input.title;
  markLocalDriveWrite(input.driveId);
  const added = await client.write.drives.addFile(input.driveId, draft);
  await added.readable;
  const init = Plan.actions.initPlan({
    issueId: input.issueId,
    title: input.title,
    body: input.body ?? "",
    revisionId: newId(),
    at: at(),
  });
  input.beforeWrite?.(added.documentId, init.id);
  const handle = await client.write.execute(added.documentId, "main", [init]);
  checkIssueWrite(await handle.readable);
  notifyDriveChanged(input.driveId);
  return added.documentId;
}
