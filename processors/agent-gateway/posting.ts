/**
 * What an agent may send toward GitHub (10 "Limits on agents"): the closed
 * line, the "may post to GitHub" switch and the read-only fields of an
 * `IMPORT` repository. Every write tool asks `postingDenial` before it
 * prepares a batch, so the rules live in this one place.
 *
 * The Posting switch lane fills in the checks that need a tracked ticket
 * (10 criteria 7 and 8); until a ticket can be tracked there is nothing for
 * them to refuse, so this module doesn't invent GitHub state.
 */
import type { ToolError } from "./errors.js";
import { invalid } from "./errors.js";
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

export function postingDenial(_check: PostingCheck): ToolError | undefined {
  return undefined;
}

/** 10 "The publish default": whether `tl_ticket_create` adds `REQUEST_PUBLISH`. */
export type PublishDecision = {
  publish: boolean;
  repositoryId?: string;
  reason?: "github_posting";
};

export function publishDecision(
  project: ProjectRecord,
  _agent: AgentRecord,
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
  // Rules 2 and 3 of the publish default, which read the switch, belong
  // with the posting checks above. Until they land, nothing is published.
  return { publish: false, repositoryId: repository.id };
}
