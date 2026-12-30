/**
 * A restricted project on a tracker Switchboard, built as 02 "Drives" says
 * `createProject` builds one: its own protected drive, the project document
 * in it, and no permission-table row for a member. The bot writes every
 * document, so the project and its issues are indexed and only withheld.
 */
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import { generateId } from "document-model";
import { Project } from "../../../document-models/project/index.js";
import { projectPolicy } from "../../../document-models/project/policy.js";
import { STATUSES } from "../operations/documents.js";
import type { TestIdentity } from "../renown/index.js";
import { storeDocument } from "../store-document.js";
import type { Tracker, TrackerWorkspace } from "../tracker/index.js";

export type RestrictedProject = { driveId: string; projectId: string };

export function permissionTables(tracker: Tracker): DocumentPermissionService {
  return (
    tracker.switchboard.handle as unknown as {
      api: { documentPermissionService: DocumentPermissionService };
    }
  ).api.documentPermissionService;
}

export async function restrictedProject(
  tracker: Tracker,
  workspace: TrackerWorkspace,
): Promise<RestrictedProject> {
  const client = tracker.switchboard.client;
  const drive = await client.write.drives.create({
    global: { name: "Restricted" },
    slug: `restricted-${generateId().slice(0, 8)}`,
  });
  await drive.readable;
  const driveId = drive.documentId;
  await permissionTables(tracker).setDocumentProtection(driveId, true);
  const policy = projectPolicy(workspace.rosters, workspace.botAddress);
  const statuses = STATUSES.map((status) => ({ ...status, id: generateId() }));
  const projectId = await storeDocument(
    client,
    driveId,
    "issueyard/project",
    policy,
    [
      Project.actions.initProject({
        workspaceId: workspace.workspaceId,
        key: "SEC",
        name: "SEC",
        restricted: true,
        rosterId: null,
        statuses,
        features: {
          cycles: false,
          initiatives: true,
          estimates: false,
          subIssues: true,
        },
        automation: {
          agentStartedStatusId: null,
          prOpenedStatusId: null,
          prMergedStatusId: null,
          autoArchive: { completedDays: 28, canceledDays: 7 },
          completeParentWhenChildrenDone: false,
          closeChildrenWhenParentCloses: false,
        },
        at: new Date().toISOString(),
      } as never),
    ],
  );
  return { driveId, projectId };
}

/** An issue in the restricted project's drive. */
export function restrictedIssue(
  tracker: Tracker,
  workspace: TrackerWorkspace,
  restricted: RestrictedProject,
  title: string,
): Promise<string> {
  return tracker.createIssue(
    { ...workspace, driveId: restricted.driveId },
    restricted.projectId,
    title,
  );
}

/** A row on the restricted drive, as roster sync writes one for a project's roster. */
export function grantRestricted(
  tracker: Tracker,
  workspace: TrackerWorkspace,
  restricted: RestrictedProject,
  member: TestIdentity,
): Promise<unknown> {
  return permissionTables(tracker).grantPermission(
    restricted.driveId,
    member.address.toLowerCase(),
    "WRITE",
    workspace.botAddress.toLowerCase(),
  );
}
