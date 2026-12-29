import type { PHDocument } from "document-model";
import {
  reserveWorkspaceCreation,
  sharing,
} from "../../processors/sharing/index.js";
import type { AdminContext } from "./admin.js";
import { fail } from "./errors.js";

type Intent = { name: string; slug: string; requestId?: string | null };
type Drafts = {
  workspace: PHDocument;
  drive: PHDocument;
  rosters: PHDocument[];
};

/** Reserve *all* IDs before the slug. A retry can only finish those IDs. */
export async function creationReceipt(
  context: AdminContext,
  input: Intent,
  drafts: Drafts,
) {
  if (input.requestId == null) return undefined;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(input.requestId))
    fail("INVALID_INPUT", "Choose a valid creation request ID.");
  const db = await sharing();
  const key = {
    owner_key: context.host.key,
    caller: context.caller.toLowerCase(),
    request_id: input.requestId,
  };
  const { row, created, save } = await reserveWorkspaceCreation(db, key, {
    name: input.name,
    slug: input.slug,
    workspaceId: drafts.workspace.header.id,
    driveId: drafts.drive.header.id,
    drafts: JSON.stringify(drafts),
  });
  if (row.name !== input.name || row.slug !== input.slug)
    fail(
      "INVALID_INPUT",
      "This request was already used for another workspace.",
    );
  const saved = JSON.parse(row.drafts) as Drafts;
  if (
    saved.rosters.length !== drafts.rosters.length ||
    saved.workspace.header.id !== row.workspace_id ||
    saved.drive.header.id !== row.drive_id ||
    new Set([
      row.drive_id,
      row.workspace_id,
      ...saved.rosters.map((r) => r.header.id),
    ]).size !==
      drafts.rosters.length + 2
  )
    fail("INVALID_INPUT", "The saved organization IDs are incomplete.");
  return {
    resume: !created,
    committed: row.committed,
    registered: row.registered,
    drafts: saved,
    driveId: row.drive_id,
    save,
  };
}
