// Plan events on the ticket timeline (07 "Activity on the ticket"). 05 takes
// them from the index's `activity` rows, not from the plans' operations, so
// on a browser-only Connect offline they may be missing.
import type { ActivityRow } from "../../lib/index-api.js";
import type { WorkspaceDocument } from "../../lib/workspace.js";
import type { Entry } from "../ticket/activity.js";
import { planRef } from "./model.js";

const VERB: Record<string, string> = {
  plan_created: "added",
  plan_edited: "edited",
  plan_archived: "archived",
  plan_restored: "restored",
  plan_revision_restored: "revision",
  plan_comments_resolved: "resolved",
  plan_edit_failed: "failed",
  plan_deleted: "deleted",
};

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** Timeline entries of the index's plan rows, oldest first. */
export function planTimelineEntries(
  rows: readonly ActivityRow[],
  ticketKey: string,
  workspace: WorkspaceDocument,
): Entry[] {
  const agents = workspace.state.global.agents;
  return rows
    .filter((row) => row.family === "PLAN" && row.planId)
    .map((row): Entry => {
      const status = row.summary.reviewStatus;
      const verb =
        row.type === "plan_review_status_changed"
          ? status === "READY"
            ? "ready"
            : "draft"
          : (VERB[row.type] ?? "edited");
      const number = row.planNumber ?? (row.summary.number as number | null);
      return {
        id: row.id,
        family: "plan",
        // Creation never merges (05 "Grouping"); the rest merge per plan.
        groupKey: row.type === "plan_created" ? row.id : `plan:${row.planId}`,
        at: Date.parse(row.at),
        signer: {
          address: row.actor.address?.toLowerCase() ?? null,
          appKey:
            agents.find((agent) => agent.id === row.actor.agentId)?.appKey ??
            null,
        },
        verb,
        values: {
          ref: planRef(ticketKey, number, row.planId!),
          title: text(row.summary.title),
          revision: text(row.summary.revision),
          count: text(row.summary.count),
        },
      };
    })
    .sort((a, b) => a.at - b.at);
}
