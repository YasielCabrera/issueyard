import { toolError, type ToolError } from "./errors.js";
import type { Ctx } from "./tools.js";
import type { ProjectRecord, ReadApi, WorkspaceRecord } from "./world.js";

/**
 * The write tools a guest's agent can't call (04 "Roles as rosters"): a
 * guest comments, and every other write is a member operation. Checked here
 * so the answer is `denied: role` whatever the reactor would say. The issue
 * tools run first for every tool name, so one check covers the plan tools.
 */
const MEMBER_TOOLS = new Set([
  "iy_issue_create",
  "iy_issue_create_many",
  "iy_issue_update",
  "iy_issue_move",
  "iy_issue_link",
  "iy_issue_unlink",
  "iy_issue_relate",
  "iy_issue_set_agent",
  "iy_attachment_upload",
  "iy_plan_create",
  "iy_plan_update",
  "iy_plan_reopen_comment",
]);

export type Role = "owner" | "admin" | "member" | "guest";

/** `address`'s role in a workspace, from its role rosters; null when it holds none. */
export async function rosterRole(
  read: ReadApi,
  workspace: Pick<WorkspaceRecord, "rosters">,
  address: string,
): Promise<Role | null> {
  const { rosters } = workspace;
  for (const [role, id] of [
    ["owner", rosters.owners],
    ["admin", rosters.admins],
    ["member", rosters.members],
    ["guest", rosters.guests],
  ] as const) {
    const roster = await read.get(id);
    const members =
      (roster?.state.global as { members?: string[] } | undefined)?.members ??
      [];
    if (members.some((item) => item.toLowerCase() === address)) return role;
  }
  return null;
}

/** The caller's role in the session's workspace, from the role rosters. */
export async function roleOf(ctx: Ctx): Promise<string> {
  return (
    (await rosterRole(
      ctx.deps.read,
      ctx.session.workspace,
      ctx.session.agent.onBehalfOf,
    )) ?? "member"
  );
}

/**
 * Whether the caller's member changes project configuration: an owner or
 * an admin (04 "Roles as rosters"). The route checks it itself, because
 * trusted-team mode doesn't enforce document policies.
 */
export async function mayConfigureProjects(ctx: Ctx): Promise<boolean> {
  const role = await roleOf(ctx);
  return role === "owner" || role === "admin";
}

/** Whether `iy_label_create` would write in this project for the session. */
export async function mayCreateLabels(
  ctx: Ctx,
  project: Pick<ProjectRecord, "archivedAt">,
): Promise<boolean> {
  return (
    ctx.session.access === "issues" &&
    !project.archivedAt &&
    (await mayConfigureProjects(ctx))
  );
}

export async function memberToolDenial(
  ctx: Ctx,
  tool: string,
): Promise<ToolError | undefined> {
  if (!MEMBER_TOOLS.has(tool)) return undefined;
  return (await roleOf(ctx)) === "guest" ? toolError("FORBIDDEN") : undefined;
}
