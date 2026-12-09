import { toolError, type ToolError } from "./errors.js";
import type { Ctx } from "./tools.js";

/**
 * The write tools a guest's agent can't call (04 "Roles as rosters"): a
 * guest comments, and every other write is a member operation. Checked here
 * so the answer is `denied: role` whatever the reactor would say. The ticket
 * tools run first for every tool name, so one check covers the plan tools.
 */
const MEMBER_TOOLS = new Set([
  "iy_ticket_create",
  "iy_ticket_update",
  "iy_ticket_move",
  "iy_ticket_link",
  "iy_ticket_unlink",
  "iy_ticket_relate",
  "iy_ticket_set_agent",
  "iy_attachment_upload",
  "iy_plan_create",
  "iy_plan_update",
  "iy_plan_reopen_comment",
]);

/** The caller's role in the session's workspace, from the role rosters. */
export async function roleOf(ctx: Ctx): Promise<string> {
  const { rosters } = ctx.session.workspace;
  const address = ctx.session.agent.onBehalfOf;
  for (const [role, id] of [
    ["owner", rosters.owners],
    ["admin", rosters.admins],
    ["member", rosters.members],
    ["guest", rosters.guests],
  ] as const) {
    const roster = await ctx.deps.read.get(id);
    const members =
      (roster?.state.global as { members?: string[] } | undefined)?.members ??
      [];
    if (members.some((item) => item.toLowerCase() === address)) return role;
  }
  return "member";
}

export async function memberToolDenial(
  ctx: Ctx,
  tool: string,
): Promise<ToolError | undefined> {
  if (!MEMBER_TOOLS.has(tool)) return undefined;
  return (await roleOf(ctx)) === "guest" ? toolError("FORBIDDEN") : undefined;
}
