/**
 * What an agent may send toward GitHub (10 "Limits on agents"): the closed
 * line, the "may post to GitHub" switch and the read-only fields of an
 * `IMPORT` repository. Every write tool asks `postingDenial` before it
 * prepares a batch, so the rules live in this one place. github-sync checks
 * the switch again for operations that never passed the route
 * (08 "Agents and GitHub").
 */
import type { ToolError } from "./errors.js";
import { denied, invalid } from "./errors.js";
import type {
  AgentRecord,
  ProjectRecord,
  StatusRecord,
  TicketRecord,
} from "./world.js";

export type PostingCheck =
  | {
      tool: "tl_ticket_update";
      agent: AgentRecord;
      ticket: TicketRecord;
      project: ProjectRecord;
      /** The fields the call changes, as the tool names them. */
      fields: string[];
      /** The status the call moves the ticket to, when it does. */
      status?: StatusRecord;
    }
  | {
      tool: "tl_comment_add";
      agent: AgentRecord;
      ticket: TicketRecord;
      project: ProjectRecord;
      internal: boolean;
    }
  | {
      tool: "tl_ticket_move" | "tl_ticket_set_agent" | "tl_ticket_link";
      agent: AgentRecord;
      ticket: TicketRecord;
      project: ProjectRecord;
    };

/** The ticket fields a `TWO_WAY` push sends, besides the state (08 "What pushes"). */
const SYNCED = ["title", "description", "labels", "assignees"];
/** The fields nobody edits on a tracked ticket of an `IMPORT` repository. */
const IMPORT_READ_ONLY = ["title", "description"];

/** D14, D23: the switch, for an agent that writes tickets and isn't revoked. */
export function mayPost(agent: AgentRecord): boolean {
  return (
    agent.mayPostToGitHub && agent.access === "TICKETS" && !agent.revokedAt
  );
}

/** The repository a tracked ticket syncs with; none for a native or stopped ticket. */
function trackedRepository(ticket: TicketRecord, project: ProjectRecord) {
  const github = ticket.state.github;
  if (github?.tracking !== "TRACKED") return undefined;
  return project.repositories.find(
    (repository) => repository.id === github.repositoryId,
  );
}

const closed = (status: StatusRecord | undefined) =>
  status?.category === "COMPLETED" || status?.category === "CANCELED";

export function postingDenial(check: PostingCheck): ToolError | undefined {
  const repository = trackedRepository(check.ticket, check.project);
  if (!repository) return undefined;
  if (check.tool === "tl_comment_add") {
    if (check.internal || repository.syncMode !== "TWO_WAY") return undefined;
    if (mayPost(check.agent)) return undefined;
    return denied(
      "github_posting",
      "This agent may not post to GitHub, so it can only add internal comments to this ticket. Leave out internal: false, or ask a member to turn on \"may post to GitHub\" in Settings → Agents.",
    );
  }
  if (check.tool !== "tl_ticket_update") return undefined;
  if (check.fields.includes("status")) {
    const current = check.project.statuses.find(
      (status) => status.id === check.ticket.state.statusId,
    );
    if (closed(current) !== closed(check.status))
      return denied(
        "github_closed_line",
        "Agents don't close or reopen GitHub issues. Move the ticket among backlog, unstarted and started statuses, or ask a member to close it.",
      );
  }
  if (repository.syncMode === "IMPORT") {
    const fields = check.fields.filter((field) =>
      IMPORT_READ_ONLY.includes(field),
    );
    if (fields.length > 0)
      return denied(
        "import_read_only",
        "This ticket is imported from GitHub, so its title and description are read-only. Change them on GitHub.",
        { fields },
      );
    return undefined;
  }
  if (repository.syncMode !== "TWO_WAY" || mayPost(check.agent))
    return undefined;
  const fields = check.fields.filter((field) => SYNCED.includes(field));
  if (fields.length === 0) return undefined;
  return denied(
    "github_posting",
    `This agent may not post to GitHub, and ${fields.join(", ")} would reach the issue. Nothing was changed. Leave out ${fields.join(", ")}, or ask a member to turn on "may post to GitHub" in Settings → Agents.`,
    { fields },
  );
}

/** 10 "The publish default": whether `tl_ticket_create` adds `REQUEST_PUBLISH`. */
export type PublishDecision = {
  publish: boolean;
  repositoryId?: string;
  reason?: "github_posting";
};

export function publishDecision(
  project: ProjectRecord,
  agent: AgentRecord,
  requested: boolean | undefined,
): PublishDecision | ToolError {
  const repository = project.repositories.find(
    (entry) => entry.isDefault && entry.syncMode === "TWO_WAY",
  );
  if (!repository) {
    if (requested === true)
      return invalid(
        "publish",
        "This project has no default two-way repository, so a ticket can't be published from here.",
      );
    return { publish: false };
  }
  if (mayPost(agent))
    return {
      publish: requested ?? repository.publishNewTickets,
      repositoryId: repository.id,
    };
  if (requested === true)
    return denied(
      "github_posting",
      'This agent may not post to GitHub, so it can\'t publish a ticket. Call again without publish, or ask a member to turn on "may post to GitHub" in Settings → Agents.',
    );
  return {
    publish: false,
    repositoryId: repository.id,
    ...(requested === undefined ? { reason: "github_posting" as const } : {}),
  };
}
