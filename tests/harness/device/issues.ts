import { generateId } from "document-model";
import { IssueV1 } from "../../../document-models/index.js";
import { issuePolicy } from "../../../document-models/issue/policy.js";
import type { Tracker, TrackerWorkspace } from "../tracker/index.js";

/**
 * An issue born as Issue v1, as one that existed before Issue v2 shipped,
 * with `agentId` working on it. Returns its id.
 */
export async function addV1Issue(
  owner: Tracker,
  workspace: TrackerWorkspace,
  projectId: string,
  agentId: string,
): Promise<string> {
  const client = owner.switchboard.client;
  const project = await client.read.get(projectId);
  const todo = (
    project.state as unknown as {
      global: { statuses: { id: string; category: string }[] };
    }
  ).global.statuses.find((status) => status.category === "UNSTARTED")!;
  const policy = issuePolicy(workspace.rosters, workspace.botAddress);
  const document = await client.read.newDocument("issueyard/issue", {
    documentModelVersion: 1,
    initialState: { auth: policy },
  });
  (document.state as { auth?: unknown }).auth = policy;
  const added = await client.write.drives.addFile(workspace.driveId, document);
  await added.readable;
  const at = new Date().toISOString();
  const init = await client.write.execute(added.documentId, "main", [
    IssueV1.actions.initIssue({
      projectId,
      title: "Born at v1",
      description: "",
      revisionId: generateId(),
      statusId: todo.id,
      sortKey: `a${Date.now().toString(36)}`,
      priority: "NONE",
      source: "NATIVE",
      at,
    } as never),
    IssueV1.actions.setAgent({ agentId, note: "on it", at }),
  ]);
  await init.readable;
  return added.documentId;
}
