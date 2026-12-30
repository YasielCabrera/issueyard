import { generateId } from "document-model";
import { IssueV1 } from "../../../document-models/index.js";
import { issuePolicy } from "../../../document-models/issue/policy.js";
import { storeDocument } from "../store-document.js";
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
  const at = new Date().toISOString();
  return storeDocument(
    client,
    workspace.driveId,
    "issueyard/issue",
    policy,
    [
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
    ],
    1,
  );
}
