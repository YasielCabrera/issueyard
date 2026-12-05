import { markLocalDriveWrite } from "@powerhousedao/reactor-browser";
import { getFullReactorClient } from "../../lib/reactor.js";
import { Plan } from "document-models/plan";
import { planPolicy } from "../../../document-models/plan/policy.js";
import { at, newId } from "../../lib/dispatch.js";
import type { WorkspaceState } from "../../lib/workspace.js";
import { notifyDriveChanged } from "../../lib/workspace.js";
import { PLAN_TYPE } from "../../lib/workspace.js";

/** Stores a new plan on the ticket and returns its document id. */
export async function createPlan(input: {
  driveId: string;
  workspace: WorkspaceState;
  ticketId: string;
  title: string;
  body?: string;
}) {
  const client = getFullReactorClient();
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
  const handle = await client.write.execute(added.documentId, "main", [
    Plan.actions.initPlan({
      ticketId: input.ticketId,
      title: input.title,
      body: input.body ?? "",
      revisionId: newId(),
      at: at(),
    }),
  ]);
  await handle.readable;
  notifyDriveChanged(input.driveId);
  return added.documentId;
}
