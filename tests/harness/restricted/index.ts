/**
 * A restricted project on a tracker Switchboard, built as 02 "Drives" says
 * `createProject` builds one: its own protected drive, the project document
 * in it, and no permission-table row for a member. The bot writes every
 * document, so the project and its tickets are indexed and only withheld.
 */
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import { generateId } from "document-model";
import { Project } from "../../../document-models/project/index.js";
import { projectPolicy } from "../../../document-models/project/policy.js";
import { STATUSES } from "../operations/documents.js";
import type { TestIdentity } from "../renown/index.js";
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
  key = "SEC",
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
  const project = await client.read.newDocument("ticket-landia/project", {
    initialState: { auth: policy },
  });
  (project.state as { auth?: unknown }).auth = policy;
  const added = await client.write.drives.addFile(driveId, project);
  await added.readable;
  const projectId = added.documentId;
  const statuses = STATUSES.map((status) => ({ ...status, id: generateId() }));
  const job = await client.write.execute(projectId, "main", [
    Project.actions.initProject({
      workspaceId: workspace.workspaceId,
      key,
      name: key,
      restricted: true,
      rosterId: null,
      statuses,
      features: {
        cycles: false,
        initiatives: true,
        estimates: false,
        subTickets: true,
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
  ]);
  await job.readable;
  return { driveId, projectId };
}

/** A ticket in the restricted project's drive. */
export function restrictedTicket(
  tracker: Tracker,
  workspace: TrackerWorkspace,
  restricted: RestrictedProject,
  title: string,
): Promise<string> {
  return tracker.createTicket(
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

export function revokeRestricted(
  tracker: Tracker,
  restricted: RestrictedProject,
  member: TestIdentity,
): Promise<unknown> {
  return permissionTables(tracker).revokePermission(
    restricted.driveId,
    member.address.toLowerCase(),
  );
}
